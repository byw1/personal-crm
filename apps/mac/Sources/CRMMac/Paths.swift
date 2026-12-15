import Foundation

/// Where everything lives.
///
/// Read-only things ship inside the app (`Contents/Resources`):
///   runtime/node/bin/node   Node.js 22
///   server/                 the built CRM
///
/// The data folder is the same one every way of running the CRM uses, so the
/// app, Docker and the headless install all agree on it:
///   ~/Library/Application Support/personal-crm/
///     crm.sqlite, backups/, logs/, run/ (state the web Status page reads),
///     update/ (update progress and the database copy taken before one)
///
/// The app's own files (the previous app, kept for rolling back an update)
/// sit next to it, in ~/Library/Application Support/personal-crm-mac/.
enum Paths {
    static let resources: URL = {
        if let dir = ProcessInfo.processInfo.environment["CRM_RESOURCES_DIR"] {
            return URL(fileURLWithPath: dir, isDirectory: true)
        }
        return Bundle.main.resourceURL ?? URL(fileURLWithPath: ".", isDirectory: true)
    }()

    static var server: URL { resources.appendingPathComponent("server", isDirectory: true) }
    static var node: URL { resources.appendingPathComponent("runtime/node/bin/node") }

    private static var supportBase: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    }

    /// Must match `STABLE.dataDirName` in packages/brand: never follows a rename.
    static let data: URL = {
        if let dir = ProcessInfo.processInfo.environment["CRM_DATA_DIR"], !dir.isEmpty {
            return URL(fileURLWithPath: dir, isDirectory: true)
        }
        return supportBase.appendingPathComponent("personal-crm", isDirectory: true)
    }()

    static var database: URL { data.appendingPathComponent("crm.sqlite") }
    static var defaultBackups: URL { data.appendingPathComponent("backups", isDirectory: true) }
    static var logs: URL { data.appendingPathComponent("logs", isDirectory: true) }
    static var serverLog: URL { logs.appendingPathComponent("crm.log") }
    static var appLog: URL { logs.appendingPathComponent("app.log") }
    static var run: URL { data.appendingPathComponent("run", isDirectory: true) }
    static var state: URL { run.appendingPathComponent("state.json") }
    static var restartRequest: URL { run.appendingPathComponent("restart") }
    static var updateRequest: URL { run.appendingPathComponent("update-request") }
    static var update: URL { data.appendingPathComponent("update", isDirectory: true) }
    static var updateStatus: URL { update.appendingPathComponent("status.json") }
    static var updatePending: URL { update.appendingPathComponent("pending.json") }
    static var updateLog: URL { update.appendingPathComponent("update.log") }
    static var preUpdate: URL { update.appendingPathComponent("pre-update", isDirectory: true) }

    static let appFiles: URL = {
        if let dir = ProcessInfo.processInfo.environment["CRM_APP_FILES_DIR"], !dir.isEmpty {
            return URL(fileURLWithPath: dir, isDirectory: true)
        }
        return supportBase.appendingPathComponent("personal-crm-mac", isDirectory: true)
    }()

    static var previousApps: URL { appFiles.appendingPathComponent("previous", isDirectory: true) }

    static func prepare() throws {
        let fm = FileManager.default
        for dir in [data, logs, run, update, appFiles] {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: data.path)
    }

    /// True in a real build, where the server and Node are bundled.
    static var hasBundledServer: Bool {
        let fm = FileManager.default
        return fm.isExecutableFile(atPath: node.path)
            && fm.fileExists(atPath: server.appendingPathComponent("packages/db/dist/migrate.js").path)
            && fm.fileExists(atPath: server.appendingPathComponent("apps/web/.next").path)
    }
}

extension FileManager {
    func writeJSON<T: Encodable>(_ value: T, to url: URL) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(value) else { return }
        try? createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: .atomic)
    }

    func readJSON<T: Decodable>(_ type: T.Type, from url: URL) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(type, from: data)
    }
}

/// Timestamped lines appended to a log file that rolls over at 10 MB.
final class LogFile: @unchecked Sendable {
    private let url: URL
    private let lock = NSLock()
    private var handle: FileHandle?
    private static let stamp: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    init(_ url: URL) { self.url = url }

    func write(_ tag: String, _ line: String) {
        guard !line.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        if handle == nil { handle = open() }
        let text = "\(Self.stamp.string(from: Date())) \(tag) \(line)\n"
        handle?.write(Data(text.utf8))
        if let size = try? handle?.offset(), size > 10_000_000 {
            try? handle?.close()
            handle = nil
            let fm = FileManager.default
            let old = url.appendingPathExtension("1")
            try? fm.removeItem(at: old)
            try? fm.moveItem(at: url, to: old)
        }
    }

    private func open() -> FileHandle? {
        let fm = FileManager.default
        try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !fm.fileExists(atPath: url.path) { fm.createFile(atPath: url.path, contents: nil) }
        let h = try? FileHandle(forWritingTo: url)
        _ = try? h?.seekToEnd()
        return h
    }
}

enum AppLog {
    static let file = LogFile(Paths.appLog)
    static func info(_ line: String) { file.write("[mac]", line) }
}
