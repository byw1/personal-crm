import AppKit
import Combine
import Foundation

/// Everything the screens show, refreshed from the running server.
@MainActor
final class AppModel: ObservableObject {
    let server = ServerController()
    let updater = Updater()
    let sync = SyncController()
    let comms = CommsController()
    let notifier = Notifier()

    @Published private(set) var status: SystemStatus?
    @Published private(set) var access: AccessInfo?
    @Published private(set) var backups: BackupsInfo?
    @Published private(set) var versions: [VersionInfo] = []
    @Published var busy: String?
    @Published var message: Banner?

    struct Banner: Equatable, Identifiable {
        enum Tone { case good, bad }
        var tone: Tone
        var text: String
        var id: String { text }
    }

    // MARK: Settings kept on this Mac

    var setupComplete: Bool {
        get { UserDefaults.standard.bool(forKey: "setupComplete") }
        set { UserDefaults.standard.set(newValue, forKey: "setupComplete"); objectWillChange.send() }
    }

    var keepAwake: Bool {
        get { UserDefaults.standard.object(forKey: "keepAwake") as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: "keepAwake")
            MacSystem.keepAwake(newValue)
            objectWillChange.send()
        }
    }

    private var api: LocalAPI { LocalAPI(base: server.localURL, token: server.token) }
    private var poller: Timer?
    private var forward: AnyCancellable?
    private var forwardComms: AnyCancellable?

    // MARK: Life cycle

    func launch() async {
        MacSystem.keepAwake(keepAwake)
        notifier.open = { [weak self] path in self?.openCRM(path) }
        notifier.act = { [weak self] id, action in
            Task { @MainActor in await self?.notificationButton(id, action) }
        }
        notifier.start()
        updater.start()
        if await updater.finishPendingUpdate(server: server) == false {
            await server.start()
        }
        await refresh()
        // Screens watch this model; pass the sync controller's changes on.
        forward = sync.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
        sync.start { [weak self] in
            guard let self, self.server.phase.isRunning else { return nil }
            return self.api
        }
        await sync.syncNow()
        forwardComms = comms.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
        comms.start { [weak self] in
            guard let self, self.server.phase.isRunning else { return nil }
            return self.api
        }
        await comms.syncNow()
        poller = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.tick() }
        }
    }

    private func tick() async {
        await installRequestedVersion()
        await refresh()
        await deliverNotifications()
        await sendQueuedTexts()
    }

    /// The Updates pages (here and in the web app) ask for a version by
    /// writing this file, once the server has checked the data can move to it.
    private func installRequestedVersion() async {
        struct Request: Decodable { var ref: String }
        let fm = FileManager.default
        guard fm.fileExists(atPath: Paths.updateRequest.path) else { return }
        let request = fm.readJSON(Request.self, from: Paths.updateRequest)
        try? fm.removeItem(at: Paths.updateRequest)
        guard let request else { return }
        await updater.install(tag: request.ref, server: server)
    }

    /// A button on a notification: the server does it; Text opens the send screen.
    private func notificationButton(_ id: String, _ action: String) async {
        struct Act: Encodable { let id: String; let action: String }
        guard let result = try? await api.post("notifications/act", body: Act(id: id, action: action), as: ActResult.self) else {
            openCRM("/")
            return
        }
        if let url = result.url {
            openCRM(url)
        } else if !result.ok {
            message = Banner(tone: .bad, text: result.message)
        }
    }

    /// Texts you tapped Send on in the CRM (when sending from the Mac is on).
    /// Each is claimed first, so a text cancelled in its Undo window, or
    /// picked up twice, is never sent; then sent with Messages and reported.
    private func sendQueuedTexts() async {
        guard server.phase.isRunning,
              let pending = try? await api.get("outbox", as: OutboxInfo.self),
              !pending.items.isEmpty
        else { return }
        struct ID: Encodable { let id: String }
        struct Report: Encodable { let id: String; let ok: Bool; let error: String? }
        for item in pending.items {
            guard let claim = try? await api.post("outbox/claim", body: ID(id: item.id), as: Claimed.self),
                  claim.ok
            else { continue }
            do {
                try Messages.send(to: item.to, body: item.body)
                _ = try? await api.post("outbox/result", body: Report(id: item.id, ok: true, error: nil), as: OK.self)
                AppLog.info("Sent a text to \(item.name).")
            } catch {
                _ = try? await api.post(
                    "outbox/result",
                    body: Report(id: item.id, ok: false, error: error.localizedDescription),
                    as: OK.self
                )
                AppLog.info("Couldn't send a text to \(item.name): \(error.localizedDescription)")
            }
        }
    }

    /// Show what the server has for us (digest, reminders, birthdays). Nothing
    /// is acknowledged unless macOS showed it, so a refusal loses nothing.
    private func deliverNotifications() async {
        guard server.phase.isRunning,
              let pending = try? await api.get("notifications", as: NotificationsInfo.self),
              !pending.items.isEmpty,
              await notifier.authorized()
        else { return }
        let shown = await notifier.show(pending.items)
        guard !shown.isEmpty else { return }
        struct Ack: Encodable { let ids: [String] }
        _ = try? await api.post("notifications/ack", body: Ack(ids: shown), as: OK.self)
    }

    /// For the self-test: the notifications endpoint answers.
    func notificationsEndpointWorks() async -> Bool {
        (try? await api.get("notifications", as: NotificationsInfo.self)) != nil
    }

    func refresh() async {
        guard server.phase.isRunning else { return }
        async let s = try? api.get("status", as: SystemStatus.self)
        async let a = try? api.get("access", as: AccessInfo.self)
        async let b = try? api.get("backups", as: BackupsInfo.self)
        let (ss, aa, bb) = await (s, a, b)
        if let ss { status = ss }
        if let aa { access = aa }
        if let bb { backups = bb }
        await sync.refreshStatus()
    }

    // MARK: Actions

    func loadVersions() async {
        guard server.phase.isRunning else { return }
        if let list = try? await api.get("versions", as: VersionsInfo.self) { versions = list.versions }
    }

    /// Move to another version, newer or older.
    func switchVersion(_ v: VersionInfo) async {
        struct Body: Encodable { let version: String }
        await perform("Starting…") {
            _ = try await self.api.post("versions/switch", body: Body(version: v.version), as: OK.self)
            return "Getting \(v.version)…"
        }
        await installRequestedVersion()
    }

    func openCRM(_ path: String = "") {
        let trimmed = path.hasPrefix("/") ? String(path.dropFirst()) : path
        NSWorkspace.shared.open(server.localURL.appendingPathComponent(trimmed))
    }

    /// Open the page that sets a new password, with a one-time code from the
    /// server filled in. It goes after the #, which is never sent or logged.
    func resetPassword() async throws {
        struct Code: Decodable { let code: String }
        let code = try await api.post("password/code", as: Code.self).code
        var url = URLComponents(url: server.localURL.appendingPathComponent("recover"), resolvingAgainstBaseURL: false)
        url?.fragment = "code=\(code)"
        if let url = url?.url { NSWorkspace.shared.open(url) }
    }

    /// The address to give a phone: Tailscale https when on, then crm.local, then the LAN address.
    var phoneURL: String? {
        if let ts = access?.tailscale, ts.serving, let url = ts.url { return url }
        if let local = access?.urls.first(where: { $0.url.contains(".local:") && $0.works == true }) { return local.url }
        if let ip = Network.lanAddress() { return "http://\(ip):\(server.port)" }
        return nil
    }

    func backUpNow() async {
        await perform("Backing up…") {
            let run = try await self.api.post("backups/run", as: BackupRun.self)
            return "Backed up (\(Format.bytes(Double(run.sizeBytes ?? 0))))."
        }
    }

    func setBackupFolder(_ url: URL?) async {
        await perform("Saving…") {
            self.backups = try await self.api.put("backups", BackupSettingsPatch(dir: .some(url?.path)), as: BackupsInfo.self)
            return url == nil ? "Backups go to the data folder." : "Backups go to \(url!.lastPathComponent)."
        }
    }

    func saveBackupSchedule(keep: Int, hour: Int, enabled: Bool) async {
        await perform("Saving…") {
            self.backups = try await self.api.put("backups", BackupSettingsPatch(keep: keep, hour: hour, enabled: enabled), as: BackupsInfo.self)
            return "Saved."
        }
    }

    func restore(_ file: BackupFile) async {
        struct Body: Encodable { let name: String }
        await perform("Restoring…") {
            try await self.api.post("backups/restore", body: Body(name: file.name), as: OK.self)
            return "Restored the backup from \(Format.date(file.at)). What you had before is saved as “Before a restore”."
        }
    }

    func turnOnTailscale() async {
        await perform("Turning on https…") {
            try await self.api.post("tailscale", as: OK.self)
            return "Tailscale https is on."
        }
    }

    func restartServer() async {
        busy = "Restarting…"
        await server.restart()
        busy = nil
        await refresh()
    }

    /// For `--self-test`: the sync routes take an empty sync and report status.
    func syncSelfTest() async -> Bool {
        do {
            _ = try await api.post("contacts/sync", body: ContactsPayload(contacts: [], complete: false), as: ContactsSyncResult.self)
            let now = SyncController.iso(Date())
            _ = try await api.post("calendar/sync", body: CalendarPayload(events: [], from: now, to: now), as: CalendarSyncResult.self)
            return (try await api.get("sync", as: SyncStatus.self)).contacts != nil
        } catch {
            print("[self-test] sync: \(error.localizedDescription)")
            return false
        }
    }

    /// For `--self-test`: the versions route answers (GitHub may not).
    func versionsSelfTest() async -> Bool {
        (try? await api.get("versions", as: VersionsInfo.self)) != nil
    }

    func commsSelfTest() async -> Bool {
        await CommsSelfTest.run(api: api)
    }

    private func perform(_ label: String, _ work: @MainActor () async throws -> String) async {
        busy = label
        defer { busy = nil }
        do {
            let text = try await work()
            message = Banner(tone: .good, text: text)
        } catch {
            message = Banner(tone: .bad, text: error.localizedDescription)
        }
        await refresh()
    }
}

/// Display helpers.
enum Format {
    static func bytes(_ n: Double?) -> String {
        guard let n else { return "—" }
        return ByteCountFormatter.string(fromByteCount: Int64(n), countStyle: .file)
    }

    static func parse(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: iso) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: iso)
    }

    static func date(_ iso: String) -> String {
        guard let d = parse(iso) else { return iso }
        return d.formatted(date: .abbreviated, time: .shortened)
    }

    static func ago(_ iso: String?) -> String {
        guard let iso, let d = parse(iso) else { return "never" }
        return ago(d)
    }

    static func ago(_ d: Date) -> String {
        if Date().timeIntervalSince(d) < 60 { return "just now" }
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .full
        return f.localizedString(for: d, relativeTo: Date())
    }

    static func duration(_ seconds: Double) -> String {
        let f = DateComponentsFormatter()
        f.allowedUnits = seconds >= 86400 ? [.day, .hour] : [.hour, .minute]
        f.unitsStyle = .abbreviated
        return f.string(from: seconds) ?? "—"
    }
}
