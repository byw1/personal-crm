import AppKit
import CryptoKit
import Foundation

/// Keeps the app current from GitHub Releases, and undoes an update that
/// doesn't work.
///
/// Installing:
/// 1. Downloads the disk image for this Mac's chip and checks it: GitHub's
///    SHA-256, the code signature, the bundle id and version, and the same
///    Developer ID team as this copy when this copy has one.
/// 2. Stops the server and copies the database files (`update/pre-update`).
/// 3. Writes `update/pending.json`, then a small helper swaps the apps once
///    this one has quit (the old one is kept in `personal-crm-mac/previous`)
///    and opens the new one.
///
/// Any release can be installed, older ones too. For an older one the server
/// has already checked the data can go back and left its permission
/// (`versions/switch`); the older server then undoes the newer changes as it
/// starts.
///
/// The new app sees `pending.json` and starts the server. If it isn't
/// healthy within three minutes, it puts the database copy back, swaps the
/// old app back in and opens it. Progress and the result go to
/// `update/status.json`, which the web Updates page shows too.
@MainActor
final class Updater: ObservableObject {
    struct Release: Equatable {
        var version: String
        var tag: String
        var notesURL: URL
        var download: URL
        var sha256: String?
        var prerelease = false
    }

    enum State: Equatable {
        case idle
        case checking
        case upToDate
        case available(Release)
        case working(String)
        case failed(String)
    }

    @Published private(set) var state: State = .idle
    @Published private(set) var lastChecked: Date?
    @Published private(set) var lastResult: StatusFile?

    var available: Release? {
        if case .available(let r) = state { return r }
        return nil
    }

    var autoCheck: Bool {
        get { UserDefaults.standard.object(forKey: "checkForUpdates") as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: "checkForUpdates")
            objectWillChange.send()
        }
    }

    private var timer: Timer?

    init() {
        lastResult = FileManager.default.readJSON(StatusFile.self, from: Paths.updateStatus)
    }

    func start() {
        guard Bundle.main.bundleURL.pathExtension == "app" else { return }
        if autoCheck { Task { await check(quietly: true) } }
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 60 * 60, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.autoCheck else { return }
                await self.check(quietly: true)
            }
        }
    }

    // MARK: Checking

    func check(quietly: Bool = false) async {
        switch state {
        case .working, .checking: return
        default: break
        }
        state = .checking
        do {
            let release = try await Self.latestRelease()
            lastChecked = Date()
            if let release, Self.isNewer(release.version, than: Brand.version) {
                state = .available(release)
            } else {
                state = .upToDate
            }
        } catch {
            state = quietly ? .idle : .failed("Couldn’t check for updates: \(error.localizedDescription)")
        }
    }

    /// Find the release with this tag and install it, whatever its version.
    func install(tag: String, server: ServerController) async {
        switch state {
        case .working: return
        default: break
        }
        state = .checking
        do {
            guard let release = try await Self.release("tags/\(tag)") else {
                throw UpdateError("There’s no download of \(tag) for this Mac.")
            }
            await install(release, server: server)
        } catch {
            fail(to: .init(version: tag, ref: tag), started: Date(), error)
        }
    }

    private static func latestRelease() async throws -> Release? {
        guard let release = try await release("latest"), !release.prerelease else { return nil }
        return release
    }

    /// `which`: "latest" or "tags/v1.2.3".
    private static func release(_ which: String) async throws -> Release? {
        guard let url = URL(string: "https://api.github.com/repos/\(Brand.repo)/releases/\(which)") else { return nil }
        var request = URLRequest(url: url)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("\(Brand.slug)-mac", forHTTPHeaderField: "User-Agent")
        request.timeoutInterval = 20
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { return nil }
        guard status == 200 else { throw UpdateError("GitHub answered \(status).") }

        struct Asset: Decodable {
            let name: String
            let browser_download_url: URL
            let digest: String?
        }
        struct Payload: Decodable {
            let tag_name: String
            let html_url: URL
            let draft: Bool
            let prerelease: Bool
            let assets: [Asset]
        }
        let payload = try JSONDecoder().decode(Payload.self, from: data)
        guard !payload.draft,
              let asset = payload.assets.first(where: { $0.name == Brand.dmgAssetName })
        else { return nil }
        let version = payload.tag_name.hasPrefix("v") ? String(payload.tag_name.dropFirst()) : payload.tag_name
        let sha = asset.digest.flatMap { $0.hasPrefix("sha256:") ? String($0.dropFirst(7)) : nil }
        return Release(version: version, tag: payload.tag_name, notesURL: payload.html_url, download: asset.browser_download_url, sha256: sha, prerelease: payload.prerelease)
    }

    nonisolated static func isNewer(_ candidate: String, than current: String) -> Bool {
        func parts(_ v: String) -> ([Int], Bool) {
            let core = v.split(separator: "-", maxSplits: 1)
            let numbers = core.first.map { $0.split(separator: ".").map { Int($0) ?? 0 } } ?? []
            return (numbers, core.count > 1)
        }
        let (a, aPre) = parts(candidate)
        let (b, bPre) = parts(current)
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0
            let y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return !aPre && bPre
    }

    // MARK: Installing

    func install(server: ServerController) async {
        guard let release = available else { return }
        await install(release, server: server)
    }

    private func install(_ release: Release, server: ServerController) async {
        let started = Date()
        func progress(_ step: String) {
            state = .working(step)
            writeStatus(.init(state: "running", step: step, from: .init(version: Brand.version), to: .init(version: release.version, ref: release.tag), startedAt: started))
        }
        do {
            try Self.checkCanReplaceItself()
            let work = FileManager.default.temporaryDirectory
                .appendingPathComponent("\(Brand.slug)-update-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)

            progress("Downloading \(release.version)…")
            let dmg = try await download(release.download, to: work.appendingPathComponent("update.dmg"))
            if let expected = release.sha256 {
                guard try Self.sha256(of: dmg).lowercased() == expected.lowercased() else {
                    throw UpdateError("The download didn’t match GitHub’s checksum. Nothing was changed.")
                }
            }
            progress("Checking the new version…")
            let newApp = try await Self.extractApp(from: dmg, into: work)
            try await Self.verify(newApp, expectedVersion: release.version)

            progress("Stopping \(Brand.name)…")
            await server.stop()
            try Self.snapshotDatabase()

            let pending = Pending(from: Brand.version, to: release.version, startedAt: started)
            FileManager.default.writeJSON(pending, to: Paths.updatePending)
            progress("Installing \(release.version)…")
            try Self.scheduleSwap(install: newApp, keepOldAs: Self.previousApp, failedCopy: nil)
            NSApp.terminate(nil)
        } catch {
            fail(to: .init(version: release.version, ref: release.tag), started: started, error)
            if !server.phase.isRunning { await server.start() }
        }
    }

    private func fail(to: StatusFile.Version, started: Date, _ error: Error) {
        let message = error.localizedDescription
        state = .failed(message)
        writeStatus(.init(state: "failed", step: "Update failed; nothing was changed", from: .init(version: Brand.version), to: to, error: message, startedAt: started, finishedAt: Date()))
    }

    /// Run at launch. Returns true when this launch is finishing an update
    /// (the caller should not start the server itself).
    func finishPendingUpdate(server: ServerController) async -> Bool {
        let fm = FileManager.default
        guard let pending = fm.readJSON(Pending.self, from: Paths.updatePending) else { return false }
        try? fm.removeItem(at: Paths.updatePending)

        guard pending.to == Brand.version else {
            // The swap didn't happen and the old app opened again.
            writeStatus(.init(state: "failed", step: "The update didn’t install; still on \(Brand.version)", from: .init(version: pending.from), to: .init(version: pending.to), error: "See update.log for details.", startedAt: pending.startedAt, finishedAt: Date()))
            return false
        }

        state = .working("Starting \(Brand.version)…")
        await server.start()
        if await server.waitUntilRunning(timeout: 180) {
            let verb = Self.isNewer(pending.from, than: Brand.version) ? "Went back" : "Updated"
            writeStatus(.init(state: "done", step: "\(verb) to \(Brand.version)", from: .init(version: pending.from), to: .init(version: pending.to), startedAt: pending.startedAt, finishedAt: Date()))
            state = .upToDate
            AppLog.info("updated \(pending.from) → \(pending.to)")
            return true
        }

        // Undo: the old app and the database as it was.
        let reason = server.phase.label
        AppLog.info("update to \(Brand.version) failed (\(reason)); rolling back")
        state = .working("Going back to \(pending.from)…")
        await server.stop()
        let previous = Self.previousApp
        guard fm.fileExists(atPath: previous.path) else {
            writeStatus(.init(state: "failed", step: "The new version didn’t start, and the previous app is missing", from: .init(version: pending.from), to: .init(version: pending.to), error: reason, logTail: Self.logTail(), startedAt: pending.startedAt, finishedAt: Date()))
            state = .failed("The new version didn’t start: \(reason)")
            return true
        }
        Self.restoreDatabaseSnapshot()
        writeStatus(.init(state: "rolled-back", step: "Rolled back to \(pending.from)", from: .init(version: pending.from), to: .init(version: pending.to), error: "\(Brand.version) didn’t start: \(reason)", logTail: Self.logTail(), startedAt: pending.startedAt, finishedAt: Date()))
        do {
            try Self.scheduleSwap(install: previous, keepOldAs: nil, failedCopy: Paths.appFiles.appendingPathComponent("failed", isDirectory: true))
            NSApp.terminate(nil)
        } catch {
            state = .failed("Couldn’t put the previous version back: \(error.localizedDescription)")
        }
        return true
    }

    // MARK: Files

    struct Pending: Codable {
        var from: String
        var to: String
        var startedAt: Date
    }

    /// Same shape as the web's UpdateStatus (apps/web/src/server/ops/runtime.ts).
    struct StatusFile: Codable, Equatable {
        struct Version: Codable, Equatable {
            var version: String
            var ref: String?
            var sha: String = ""
        }

        var state: String
        var step: String
        var from: Version?
        var to: Version?
        var error: String?
        var logTail: String?
        var startedAt: Date
        var finishedAt: Date?
    }

    private func writeStatus(_ status: StatusFile) {
        FileManager.default.writeJSON(status, to: Paths.updateStatus)
        lastResult = status
        AppLog.info("update: \(status.step)")
    }

    static var previousApp: URL {
        Paths.previousApps.appendingPathComponent(Bundle.main.bundleURL.lastPathComponent, isDirectory: true)
    }

    private static func logTail() -> String? {
        guard let text = try? String(contentsOf: Paths.serverLog, encoding: .utf8) else { return nil }
        return text.split(separator: "\n", omittingEmptySubsequences: false).suffix(30).joined(separator: "\n")
    }

    /// Plain file copies, taken while the server is stopped, so they're consistent.
    private static func snapshotDatabase() throws {
        let fm = FileManager.default
        try? fm.removeItem(at: Paths.preUpdate)
        try fm.createDirectory(at: Paths.preUpdate, withIntermediateDirectories: true)
        for suffix in ["", "-wal", "-shm"] {
            let source = URL(fileURLWithPath: Paths.database.path + suffix)
            guard fm.fileExists(atPath: source.path) else { continue }
            try fm.copyItem(at: source, to: Paths.preUpdate.appendingPathComponent(source.lastPathComponent))
        }
    }

    private static func restoreDatabaseSnapshot() {
        let fm = FileManager.default
        guard fm.fileExists(atPath: Paths.preUpdate.appendingPathComponent(Paths.database.lastPathComponent).path) else { return }
        for suffix in ["", "-wal", "-shm"] {
            let target = URL(fileURLWithPath: Paths.database.path + suffix)
            try? fm.removeItem(at: target)
            let source = Paths.preUpdate.appendingPathComponent(target.lastPathComponent)
            if fm.fileExists(atPath: source.path) { try? fm.copyItem(at: source, to: target) }
        }
    }

    // MARK: Download, check, swap

    private func download(_ url: URL, to destination: URL) async throws -> URL {
        let (file, response) = try await URLSession.shared.download(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw UpdateError("The download failed. Try again in a minute.")
        }
        try? FileManager.default.removeItem(at: destination)
        try FileManager.default.moveItem(at: file, to: destination)
        return destination
    }

    nonisolated private static func sha256(of file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private static func extractApp(from dmg: URL, into work: URL) async throws -> URL {
        let mount = work.appendingPathComponent("mount", isDirectory: true)
        try FileManager.default.createDirectory(at: mount, withIntermediateDirectories: true)
        guard await Shell.run("/usr/bin/hdiutil", ["attach", dmg.path, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount.path]).status == 0 else {
            throw UpdateError("Couldn’t open the downloaded disk image.")
        }
        defer { Task.detached { _ = await Shell.run("/usr/bin/hdiutil", ["detach", mount.path, "-force"]) } }
        let name = Bundle.main.bundleURL.lastPathComponent
        let source = mount.appendingPathComponent(name)
        guard FileManager.default.fileExists(atPath: source.path) else {
            throw UpdateError("The disk image has no \(name) in it.")
        }
        let copy = work.appendingPathComponent(name)
        guard await Shell.run("/usr/bin/ditto", [source.path, copy.path]).status == 0 else {
            throw UpdateError("Couldn’t copy the new version.")
        }
        return copy
    }

    private static func checkCanReplaceItself() throws {
        let app = Bundle.main.bundleURL
        let fm = FileManager.default
        guard fm.isWritableFile(atPath: app.deletingLastPathComponent().path), fm.isWritableFile(atPath: app.path) else {
            throw UpdateError("\(Brand.name) can’t replace itself in \(app.deletingLastPathComponent().path). Download the new version and drag it to Applications.")
        }
    }

    private static func verify(_ app: URL, expectedVersion: String) async throws {
        guard await Shell.run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path]).status == 0 else {
            throw UpdateError("The new version’s signature didn’t check out. Nothing was changed.")
        }
        guard let info = Bundle(url: app)?.infoDictionary,
              info["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier
        else { throw UpdateError("The download isn’t \(Brand.name) for Mac. Nothing was changed.") }
        if let version = info["CFBundleShortVersionString"] as? String, version != expectedVersion {
            throw UpdateError("The download is version \(version), not \(expectedVersion). Nothing was changed.")
        }
        if let team = await teamIdentifier(of: Bundle.main.bundleURL) {
            let theirs = await teamIdentifier(of: app)
            if theirs == nil, !isNewer(expectedVersion, than: Brand.version) {
                // From before the app was signed. Swapping a signed app for an
                // unsigned one is not something to do by itself.
                throw UpdateError("Version \(expectedVersion) is from before \(Brand.name) was signed with Apple, so it can’t be installed from here. Download it from GitHub and drag it to Applications. Nothing was changed.")
            }
            guard theirs == team else {
                throw UpdateError("The new version isn’t signed by the same developer. Nothing was changed.")
            }
        }
    }

    private static func teamIdentifier(of app: URL) async -> String? {
        let result = await Shell.run("/usr/bin/codesign", ["-dv", app.path])
        for line in result.output.split(separator: "\n") where line.hasPrefix("TeamIdentifier=") {
            let value = line.dropFirst("TeamIdentifier=".count)
            return value == "not set" ? nil : String(value)
        }
        return nil
    }

    /// A helper that outlives this process: wait for it to quit, move this
    /// app aside (to `keepOldAs`, or to `failedCopy` to be deleted), put
    /// `install` in its place, open it.
    private static func scheduleSwap(install: URL, keepOldAs: URL?, failedCopy: URL?) throws {
        let target = Bundle.main.bundleURL
        let fm = FileManager.default
        let aside = keepOldAs ?? (failedCopy ?? Paths.appFiles).appendingPathComponent(target.lastPathComponent, isDirectory: true)
        try fm.createDirectory(at: aside.deletingLastPathComponent(), withIntermediateDirectories: true)
        let script = """
        #!/bin/bash
        # Written by \(Brand.name) to swap app versions. Safe to delete.
        pid="$1"; source="$2"; target="$3"; aside="$4"; keep="$5"
        for _ in $(seq 1 240); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
        rm -rf "$aside"
        if mv "$target" "$aside" && /usr/bin/ditto "$source" "$target"; then
          echo "$(date): installed $source as $target"
        else
          echo "$(date): swap failed; putting the app back"
          [ -d "$target" ] || mv "$aside" "$target"
        fi
        [ "$keep" = 1 ] || rm -rf "$aside"
        /usr/bin/xattr -dr com.apple.quarantine "$target" 2>/dev/null
        /usr/bin/open "$target"
        """
        let scriptURL = fm.temporaryDirectory.appendingPathComponent("\(Brand.slug)-swap-\(UUID().uuidString).sh")
        try script.write(to: scriptURL, atomically: true, encoding: .utf8)
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.arguments = [
            scriptURL.path,
            String(ProcessInfo.processInfo.processIdentifier),
            install.path,
            target.path,
            aside.path,
            keepOldAs == nil ? "0" : "1",
        ]
        try? fm.createDirectory(at: Paths.update, withIntermediateDirectories: true)
        if !fm.fileExists(atPath: Paths.updateLog.path) { fm.createFile(atPath: Paths.updateLog.path, contents: nil) }
        if let handle = try? FileHandle(forWritingTo: Paths.updateLog) {
            _ = try? handle.seekToEnd()
            proc.standardOutput = handle
            proc.standardError = handle
        }
        try proc.run()
    }

    struct UpdateError: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }
}

/// Run a program to completion off the main thread and capture its output.
enum Shell {
    struct Result: Sendable {
        var status: Int32
        var output: String
    }

    static func run(_ path: String, _ arguments: [String]) async -> Result {
        await withCheckedContinuation { continuation in
            DispatchQueue.global().async {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: path)
                proc.arguments = arguments
                let pipe = Pipe()
                proc.standardOutput = pipe
                proc.standardError = pipe
                do {
                    try proc.run()
                } catch {
                    continuation.resume(returning: Result(status: 127, output: error.localizedDescription))
                    return
                }
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                proc.waitUntilExit()
                continuation.resume(returning: Result(status: proc.terminationStatus, output: String(decoding: data, as: UTF8.self)))
            }
        }
    }
}
