import AppKit
import Darwin
import Foundation

/// Runs the CRM server and keeps it running.
///
/// Start: `node packages/db/dist/migrate.js` (backs up and upgrades the
/// database, all or nothing), then `next start`. Output goes to
/// `logs/crm.log`, one timestamped line at a time, in the format the web
/// Status page reads.
///
/// It restarts the server if it exits (1s backoff doubling to 60s) or stops
/// answering its health check, announces `crm.local` on the network, and
/// writes `run/state.json`, which the web Status page shows.
@MainActor
final class ServerController: ObservableObject {
    enum Phase: Equatable {
        case stopped
        case starting(String)
        case running
        case restarting(String)
        /// Won't start without a person: the database is newer than this app, or files are missing.
        case blocked(String)

        var isRunning: Bool { self == .running }
        var label: String {
            switch self {
            case .stopped: return "Stopped"
            case .starting(let step): return step
            case .running: return "Running"
            case .restarting(let why): return why
            case .blocked(let why): return why
            }
        }
    }

    @Published private(set) var phase: Phase = .stopped
    @Published private(set) var port: Int = 3100
    @Published private(set) var restarts = 0
    @Published private(set) var startedAt: Date?

    /// Handed to the server; the app uses it for /api/local/*.
    let token: String = {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return bytes.map { String(format: "%02x", $0) }.joined()
    }()

    let mdnsName = "crm"
    var localURL: URL { URL(string: "http://localhost:\(port)")! }

    private let log = LogFile(Paths.serverLog)
    private var process: Process?
    private var wantRunning = false
    private var backoff: TimeInterval = 1
    private var generation = 0
    private var lastExit: StateFile.Exit?
    private var since = Date()
    private var watchdog: Timer?
    private var healthFails = 0
    private var mdns: Process?
    private var mdnsIP: String?

    var preferredPort: Int {
        get { UserDefaults.standard.object(forKey: "port") as? Int ?? 3100 }
        set { UserDefaults.standard.set(newValue, forKey: "port") }
    }

    // MARK: Start and stop

    func start() async {
        guard !wantRunning else { return }
        wantRunning = true
        since = Date()
        startWatchdog()
        await launch()
    }

    func stop() async {
        wantRunning = false
        watchdog?.invalidate()
        watchdog = nil
        generation += 1
        await terminateChild()
        stopMDNS()
        phase = .stopped
        writeState()
    }

    func restart() async {
        await stop()
        await start()
    }

    /// Wait until the server answers, or the timeout passes.
    func waitUntilRunning(timeout: TimeInterval) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if phase.isRunning { return true }
            if case .blocked = phase { return false }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        return phase.isRunning
    }

    /// While the upgrade step runs, open the browser if it's asking for a recovery key.
    private func showUnlockPageIfLocked(_ gen: Int) async {
        while !Task.isCancelled, gen == generation {
            if await Probe.isLocked(localURL), !Task.isCancelled, gen == generation {
                phase = .starting("Enter your recovery key in the page that just opened.")
                writeState()
                NSWorkspace.shared.open(localURL)
                return
            }
            try? await Task.sleep(nanoseconds: 1_000_000_000)
        }
    }

    private func launch() async {
        guard wantRunning else { return }
        guard Paths.hasBundledServer else {
            phase = .blocked("This copy of \(Brand.name) is incomplete. Download it again.")
            writeState()
            return
        }
        do { try Paths.prepare() } catch {
            phase = .blocked("Can’t create \(Paths.data.path): \(error.localizedDescription)")
            writeState()
            return
        }
        generation += 1
        let gen = generation
        port = Probe.freePort(from: preferredPort)

        phase = .starting("Preparing your data…")
        writeState()
        log.write("[mac]", "starting \(Brand.name) \(Brand.version) on port \(port)")
        // Data moved from another Mac may be encrypted: then the upgrade step
        // waits on a page that asks for the recovery key (unlock-page.ts).
        let unlock = Task { [weak self] in await self?.showUnlockPageIfLocked(gen) }
        let migrate = await runToEnd(["packages/db/dist/migrate.js"], tag: "[migrate]")
        unlock.cancel()
        guard gen == generation, wantRunning else { return }
        if migrate != 0 {
            lastExit = .init(code: Int(migrate), signal: nil, at: Date(), during: "migrate")
            if migrate == 3 {
                phase = .blocked("Your data was opened by a newer version of \(Brand.name). Update the app to use it.")
                writeState()
                return
            }
            if migrate == 4 {
                phase = .blocked("Your data is encrypted and its key isn’t on this Mac. Start again to enter your recovery key.")
                writeState()
                return
            }
            scheduleRetry("The database upgrade failed and was undone. Trying again…")
            return
        }

        phase = .starting("Starting…")
        writeState()
        let next = Paths.server.appendingPathComponent("apps/web/node_modules/next/dist/bin/next")
        let proc = makeProcess([next.path, "start", "apps/web", "-p", "\(port)", "-H", "0.0.0.0"], tag: "[app]")
        proc.terminationHandler = { [weak self] p in
            let status = p.terminationStatus
            let reason = p.terminationReason
            Task { @MainActor in self?.exited(generation: gen, status: status, signaled: reason == .uncaughtSignal) }
        }
        do {
            try proc.run()
        } catch {
            scheduleRetry("Couldn’t start the server: \(error.localizedDescription)")
            return
        }
        process = proc

        let deadline = Date().addingTimeInterval(120)
        while Date() < deadline, gen == generation, proc.isRunning {
            if await Probe.health(localURL) != nil {
                phase = .running
                startedAt = Date()
                healthFails = 0
                writeState()
                startMDNS()
                return
            }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        guard gen == generation else { return }
        if proc.isRunning {
            log.write("[mac]", "server didn't answer within 2 minutes; restarting it")
            await terminateChild()
            scheduleRetry("The server didn’t answer. Restarting…")
        }
    }

    private func exited(generation gen: Int, status: Int32, signaled: Bool) {
        guard gen == generation else { return }
        process = nil
        lastExit = .init(code: signaled ? nil : Int(status), signal: signaled ? "signal \(status)" : nil, at: Date(), during: "app")
        guard wantRunning else { return }
        log.write("[mac]", "server exited (\(signaled ? "signal" : "code") \(status))")
        if let startedAt, Date().timeIntervalSince(startedAt) > 60 { backoff = 1 }
        restarts += 1
        scheduleRetry("Stopped unexpectedly. Restarting…")
    }

    private func scheduleRetry(_ message: String) {
        phase = .restarting(message)
        writeState()
        let delay = backoff
        backoff = min(backoff * 2, 60)
        let gen = generation
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard let self, self.wantRunning, gen == self.generation, self.process == nil else { return }
            await self.launch()
        }
    }

    private func terminateChild() async {
        guard let proc = process, proc.isRunning else {
            process = nil
            return
        }
        let pid = proc.processIdentifier
        kill(pid, SIGTERM)
        if !(await Probe.waitForExit(pid: pid, timeout: 15)) {
            kill(pid, SIGKILL)
            _ = await Probe.waitForExit(pid: pid, timeout: 3)
        }
        process = nil
    }

    // MARK: Watchdog: hangs, restart requests from the web page

    private func startWatchdog() {
        watchdog?.invalidate()
        watchdog = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.tick() }
        }
    }

    private func tick() async {
        let fm = FileManager.default
        if fm.fileExists(atPath: Paths.restartRequest.path) {
            try? fm.removeItem(at: Paths.restartRequest)
            log.write("[mac]", "restart requested from Settings")
            await restart()
            return
        }
        refreshMDNS()
        guard phase.isRunning, let startedAt, Date().timeIntervalSince(startedAt) > 60 else { return }
        if await Probe.health(localURL) == nil {
            healthFails += 1
            if healthFails >= 4 {
                log.write("[mac]", "server stopped answering; restarting it")
                healthFails = 0
                restarts += 1
                generation += 1
                await terminateChild()
                await launch()
            }
        } else {
            healthFails = 0
        }
    }

    // MARK: Processes

    private var environment: [String: String] {
        var env = ProcessInfo.processInfo.environment
        let nodeDir = Paths.node.deletingLastPathComponent().path
        env["PATH"] = "\(nodeDir):/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"
        env["NODE_ENV"] = "production"
        env["NEXT_TELEMETRY_DISABLED"] = "1"
        env["PORT"] = "\(port)"
        env["CRM_DATA_DIR"] = Paths.data.path
        env["CRM_RUNTIME"] = "mac-app"
        env["CRM_LOCAL_TOKEN"] = token
        env["CRM_MDNS_NAME"] = mdnsName
        env["CRM_VERSION"] = Brand.version
        if let commit = Brand.commit { env["CRM_COMMIT"] = commit }
        return env
    }

    private func makeProcess(_ arguments: [String], tag: String) -> Process {
        let proc = Process()
        proc.executableURL = Paths.node
        proc.arguments = arguments
        proc.environment = environment
        proc.currentDirectoryURL = Paths.server
        proc.standardInput = FileHandle.nullDevice
        proc.standardOutput = lines(tag)
        proc.standardError = lines("\(tag)!")
        return proc
    }

    /// A pipe whose lines go to the log with a tag.
    private func lines(_ tag: String) -> Pipe {
        let pipe = Pipe()
        let buffer = LineBuffer()
        let log = self.log
        pipe.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            if chunk.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            for line in buffer.append(chunk) { log.write(tag, line) }
        }
        return pipe
    }

    private func runToEnd(_ arguments: [String], tag: String) async -> Int32 {
        let proc = makeProcess(arguments, tag: tag)
        return await withCheckedContinuation { continuation in
            proc.terminationHandler = { p in continuation.resume(returning: p.terminationStatus) }
            do { try proc.run() } catch {
                proc.terminationHandler = nil
                continuation.resume(returning: 127)
            }
        }
    }

    // MARK: crm.local

    /// `dns-sd -P` answers for crm.local with this Mac's LAN address, and
    /// advertises the CRM as a web service. Restarted when the address changes.
    private func startMDNS() {
        refreshMDNS(force: true)
    }

    private func refreshMDNS(force: Bool = false) {
        guard phase.isRunning else { return }
        let ip = Network.lanAddress()
        if !force, ip == mdnsIP, mdns?.isRunning == true { return }
        stopMDNS()
        mdnsIP = ip
        guard let ip else { return }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/dns-sd")
        proc.arguments = ["-P", Brand.name, "_http._tcp", "local", "\(port)", "\(mdnsName).local", ip]
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        try? proc.run()
        mdns = proc
    }

    private func stopMDNS() {
        mdns?.terminate()
        mdns = nil
    }

    // MARK: State for the web Status page

    struct StateFile: Codable {
        struct Exit: Codable {
            var code: Int?
            var signal: String?
            var at: Date
            var during: String
        }

        var pid: Int32
        var state: String
        var since: Date
        var restarts: Int
        var message: String?
        var lastExit: Exit?
        var port: Int
        var updatedAt: Date
    }

    private func writeState() {
        let state: String
        var message: String?
        switch phase {
        case .stopped: state = "stopped"
        case .starting(let m): state = "starting"; message = m
        case .running: state = "running"
        case .restarting(let m): state = "crashed"; message = m
        case .blocked(let m): state = "blocked"; message = m
        }
        FileManager.default.writeJSON(
            StateFile(
                pid: ProcessInfo.processInfo.processIdentifier,
                state: state,
                since: since,
                restarts: restarts,
                message: message,
                lastExit: lastExit,
                port: port,
                updatedAt: Date()
            ),
            to: Paths.state
        )
    }
}

/// Splits a byte stream into lines across reads.
final class LineBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var storage = Data()

    func append(_ chunk: Data) -> [String] {
        lock.lock(); defer { lock.unlock() }
        storage.append(chunk)
        var out: [String] = []
        while let nl = storage.firstIndex(of: 0x0A) {
            out.append(String(decoding: storage[storage.startIndex..<nl], as: UTF8.self))
            storage.removeSubrange(storage.startIndex...nl)
        }
        return out
    }
}

// MARK: - Probes and network

struct Health: Decodable {
    var status: String
    var version: String?
    var commit: String?
}

enum Probe {
    static func health(_ base: URL, timeout: TimeInterval = 3) async -> Health? {
        var request = URLRequest(url: base.appendingPathComponent("api/health"))
        request.timeoutInterval = timeout
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let health = try? JSONDecoder().decode(Health.self, from: data),
              health.status == "ok"
        else { return nil }
        return health
    }

    /// The start-up page that asks for an encrypted database's recovery key is up.
    static func isLocked(_ base: URL) async -> Bool {
        var request = URLRequest(url: base.appendingPathComponent("api/health"))
        request.timeoutInterval = 2
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 503,
              let answer = try? JSONDecoder().decode([String: String].self, from: data)
        else { return false }
        return answer["status"] == "locked"
    }

    static func httpOK(_ url: URL, timeout: TimeInterval = 10) async -> Bool {
        var request = URLRequest(url: url)
        request.timeoutInterval = timeout
        guard let (_, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse
        else { return false }
        return (200..<400).contains(http.statusCode)
    }

    static func isListening(port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(UInt16(truncatingIfNeeded: port).bigEndian)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }

    static func freePort(from preferred: Int, attempts: Int = 20) -> Int {
        for port in preferred..<(preferred + attempts) where !isListening(port: port) {
            return port
        }
        return preferred
    }

    static func waitForExit(pid: pid_t, timeout: TimeInterval) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if kill(pid, 0) != 0 && errno != EPERM { return true }
            try? await Task.sleep(nanoseconds: 200_000_000)
        }
        return kill(pid, 0) != 0 && errno != EPERM
    }
}

enum Network {
    /// This Mac's IPv4 address on Ethernet or Wi-Fi (en0 first).
    static func lanAddress() -> String? {
        var found: [(String, String)] = []
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }
        for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let flags = Int32(ptr.pointee.ifa_flags)
            guard let sa = ptr.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET),
                  flags & IFF_UP != 0, flags & IFF_LOOPBACK == 0
            else { continue }
            let name = String(cString: ptr.pointee.ifa_name)
            guard name.hasPrefix("en") else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(sa, socklen_t(sa.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                found.append((name, String(cString: host)))
            }
        }
        return found.sorted { $0.0.count == $1.0.count ? $0.0 < $1.0 : $0.0.count < $1.0.count }.first?.1
    }
}
