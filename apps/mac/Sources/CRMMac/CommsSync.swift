import AppKit
import Foundation

/// Messages & Calls: reads Messages and the call history (with Full Disk
/// Access) every minute and hands what changed to the CRM, which logs texts
/// and calls as touches, fills in "Waiting on you", and turns notes you text
/// yourself into captures. Nothing leaves this Mac.
@MainActor
final class CommsController: ObservableObject {
    @Published private(set) var messagesAccess: CommsReader.Access = .missing
    @Published private(set) var callsAccess: CommsReader.Access = .missing
    @Published private(set) var messagesResult: SyncController.Outcome?
    @Published private(set) var callsResult: SyncController.Outcome?
    @Published private(set) var status: CommsStatus?
    @Published private(set) var running = false

    private var api: (() -> LocalAPI?)?
    private var timer: Timer?
    private let defaults = UserDefaults.standard

    // MARK: Settings kept on this Mac

    var messagesOn: Bool {
        get { defaults.bool(forKey: "commsMessages") }
        set { defaults.set(newValue, forKey: "commsMessages"); objectWillChange.send() }
    }

    var callsOn: Bool {
        get { defaults.bool(forKey: "commsCalls") }
        set { defaults.set(newValue, forKey: "commsCalls"); objectWillChange.send() }
    }

    /// Group chats of up to this many other people count as being in touch.
    static let groupLimit = 8

    var groupChatsOn: Bool {
        get { defaults.bool(forKey: "commsGroups") }
        set {
            defaults.set(newValue, forKey: "commsGroups")
            // Recount every day with the new rule.
            defaults.removeObject(forKey: "commsMessagesCursor")
            objectWillChange.send()
            Task { await syncNow() }
        }
    }

    /// "Text your CRM": notes you send yourself become captures.
    var captureOn: Bool {
        get { defaults.bool(forKey: "commsCapture") }
        set {
            defaults.set(newValue, forKey: "commsCapture")
            if newValue {
                // Only notes from now on, not years of them.
                let latest = (try? SQLiteDB(path: CommsReader.messagesPath).int("SELECT IFNULL(MAX(ROWID), 0) FROM message")) ?? 0
                defaults.set(Int(latest), forKey: "commsCaptureCursor")
            } else {
                defaults.removeObject(forKey: "commsCaptureCursor")
            }
            objectWillChange.send()
        }
    }

    private var messagesCursor: Int64 {
        get { Int64(defaults.integer(forKey: "commsMessagesCursor")) }
        set { defaults.set(Int(newValue), forKey: "commsMessagesCursor") }
    }

    private var callsCursor: Int64 {
        get { Int64(defaults.integer(forKey: "commsCallsCursor")) }
        set { defaults.set(Int(newValue), forKey: "commsCallsCursor") }
    }

    private var captureCursor: Int64? {
        defaults.object(forKey: "commsCaptureCursor") == nil ? nil : Int64(defaults.integer(forKey: "commsCaptureCursor"))
    }

    // MARK: Life cycle

    func start(api: @escaping () -> LocalAPI?) {
        self.api = api
        refreshAccess()
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.syncNow() }
        }
    }

    func refreshAccess() {
        messagesAccess = CommsReader.access(CommsReader.messagesPath)
        callsAccess = CommsReader.access(CommsReader.callsPath)
    }

    var needsFullDiskAccess: Bool {
        messagesAccess == .needsFullDiskAccess || callsAccess == .needsFullDiskAccess
    }

    func setMessages(_ on: Bool) async {
        refreshAccess()
        if on && messagesAccess != .granted { messagesOn = false; return }
        messagesOn = on
        if !on { captureOn = false }
        if on { await syncNow() }
    }

    func setCalls(_ on: Bool) async {
        refreshAccess()
        if on && callsAccess != .granted { callsOn = false; return }
        callsOn = on
        if on { await syncNow() }
    }

    static func openFullDiskAccessSettings() {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")!)
    }

    // MARK: Syncing

    func syncNow() async {
        guard !running, messagesOn || callsOn, let api = api?() else { return }
        refreshAccess()
        running = true
        defer { running = false }

        if messagesOn && messagesAccess == .granted {
            let after = messagesCursor
            let groups = groupChatsOn ? Self.groupLimit : 0
            let capture = captureOn ? captureCursor : nil
            do {
                let read = try await Task.detached(priority: .utility) {
                    try CommsReader.readMessages(afterRowID: after, groups: groups, captureAfterRowID: capture)
                }.value
                if read.maxRowID > after {
                    let r = try await post(read.payload, api)
                    messagesCursor = read.maxRowID
                    if capture != nil { defaults.set(Int(read.maxRowID), forKey: "commsCaptureCursor") }
                    var text = after == 0
                        ? "Read the last year of Messages."
                        : "Read \(read.payload.days.count) conversation-day\(read.payload.days.count == 1 ? "" : "s")."
                    if r.touches > 0 { text += " Logged \(r.touches) text\(r.touches == 1 ? "" : "s")." }
                    if r.captures > 0 { text += " \(r.captures) note\(r.captures == 1 ? "" : "s") to save." }
                    messagesResult = SyncController.Outcome(at: Date(), text: text, ok: true)
                } else if messagesResult == nil {
                    messagesResult = SyncController.Outcome(at: Date(), text: "Up to date.", ok: true)
                }
            } catch {
                AppLog.info("messages sync failed: \(error.localizedDescription)")
                messagesResult = SyncController.Outcome(at: Date(), text: error.localizedDescription, ok: false)
            }
        }

        if callsOn && callsAccess == .granted {
            let after = callsCursor
            do {
                let read = try await Task.detached(priority: .utility) {
                    try CommsReader.readCalls(afterPK: after)
                }.value
                if read.maxPK > after {
                    let r = try await post(read.payload, api)
                    callsCursor = read.maxPK
                    var text = "Read \(read.payload.calls.count) call\(read.payload.calls.count == 1 ? "" : "s")."
                    if r.touches > 0 { text += " Logged \(r.touches)." }
                    callsResult = SyncController.Outcome(at: Date(), text: text, ok: true)
                } else if callsResult == nil {
                    callsResult = SyncController.Outcome(at: Date(), text: "Up to date.", ok: true)
                }
            } catch {
                AppLog.info("calls sync failed: \(error.localizedDescription)")
                callsResult = SyncController.Outcome(at: Date(), text: error.localizedDescription, ok: false)
            }
        }
        status = try? await api.get("comms", as: CommsStatus.self)
    }

    /// Send in batches; the cursor only moves once every batch is in.
    private func post(_ payload: CommsReader.Payload, _ api: LocalAPI) async throws -> CommsReader.SyncResult {
        var total = CommsReader.SyncResult(days: 0, threads: 0, touches: 0, captures: 0)
        for batch in CommsReader.batches(payload) {
            let r = try await api.post("comms/sync", body: batch, as: CommsReader.SyncResult.self)
            total.days += r.days
            total.threads += r.threads
            total.touches += r.touches
            total.captures += r.captures
        }
        return total
    }

    func refreshStatus() async {
        guard let api = api?() else { return }
        status = try? await api.get("comms", as: CommsStatus.self)
    }
}

struct CommsStatus: Codable, Equatable {
    struct Run: Codable, Equatable { var at: String; var days: Int; var touches: Int; var captures: Int }
    var last: Run?
    var touchSince: String?
    var handles: Int
    var waiting: Int
}
