import Foundation

/// The phone's copy of the CRM: the last snapshot, the queue of changes not
/// sent yet, and the pairing. Lives in the App Group folder, so the app, its
/// widgets, the share extension and Siri all read the same files.
///
/// Thread-safe; every read and write goes through one lock. Files are small
/// JSON, written atomically.
public final class Store: @unchecked Sendable {
    public static let appGroup = "group.com.personal-crm.ios"

    /// The shared store: the App Group folder, or the app's own folder when
    /// the group isn't available (an unsigned simulator build).
    public static let shared = Store(directory: defaultDirectory())

    public static func defaultDirectory() -> URL {
        let fm = FileManager.default
        #if canImport(Darwin)
        let group = fm.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
        #else
        let group: URL? = nil
        #endif
        let base = group ?? fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        return base.appendingPathComponent("CRM", isDirectory: true)
    }

    public let directory: URL
    private let lock = NSLock()
    private var cachedSnapshot: Snapshot?
    private var cachedOutbox: [PendingAction]?

    public init(directory: URL) {
        self.directory = directory
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    private var snapshotURL: URL { directory.appendingPathComponent("snapshot.json") }
    private var outboxURL: URL { directory.appendingPathComponent("outbox.json") }
    private var credentialsURL: URL { directory.appendingPathComponent("pairing.json") }
    private var statusURL: URL { directory.appendingPathComponent("status.json") }

    private func read<T: Decodable>(_ url: URL, as: T.Type) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return try? d.decode(T.self, from: data)
    }

    private func write<T: Encodable>(_ value: T?, to url: URL) {
        guard let value else {
            try? FileManager.default.removeItem(at: url)
            return
        }
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        guard let data = try? e.encode(value) else { return }
        #if os(iOS)
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try? data.write(to: url, options: .atomic)
        #endif
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    // MARK: Pairing

    public var credentials: Credentials? {
        get { locked { read(credentialsURL, as: Credentials.self) } }
        set { locked { write(newValue, to: credentialsURL) } }
    }

    public var isPaired: Bool { credentials != nil }

    /// Forget the server and everything cached from it.
    public func signOut() {
        locked {
            write(Credentials?.none, to: credentialsURL)
            write(Snapshot?.none, to: snapshotURL)
            write([PendingAction]?.none, to: outboxURL)
            write(SyncStatus?.none, to: statusURL)
            cachedSnapshot = nil
            cachedOutbox = nil
        }
    }

    // MARK: Snapshot (with queued changes applied on top)

    /// The server's last snapshot, with changes still in the queue applied,
    /// so what you just did shows even offline.
    public var snapshot: Snapshot {
        locked {
            var s = serverSnapshotLocked() ?? .empty
            for a in outboxLocked() { s.apply(a) }
            return s
        }
    }

    public var hasSnapshot: Bool { locked { serverSnapshotLocked() != nil } }

    private func serverSnapshotLocked() -> Snapshot? {
        if cachedSnapshot == nil { cachedSnapshot = read(snapshotURL, as: Snapshot.self) }
        return cachedSnapshot
    }

    public func saveSnapshot(_ s: Snapshot) {
        locked {
            cachedSnapshot = s
            write(s, to: snapshotURL)
        }
    }

    /// Re-read files another process (a widget, the share sheet) may have written.
    public func reload() {
        locked {
            cachedSnapshot = nil
            cachedOutbox = nil
        }
    }

    // MARK: Outbox

    public var outbox: [PendingAction] { locked { outboxLocked() } }

    private func outboxLocked() -> [PendingAction] {
        if cachedOutbox == nil { cachedOutbox = read(outboxURL, as: [PendingAction].self) ?? [] }
        return cachedOutbox ?? []
    }

    public func enqueue(_ action: PendingAction) {
        locked {
            var list = outboxLocked()
            list.append(action)
            cachedOutbox = list
            write(list, to: outboxURL)
        }
    }

    func updateOutbox(_ change: (inout [PendingAction]) -> Void) {
        locked {
            var list = outboxLocked()
            change(&list)
            cachedOutbox = list
            write(list, to: outboxURL)
        }
    }

    // MARK: Status

    public var status: SyncStatus {
        get { locked { read(statusURL, as: SyncStatus.self) ?? SyncStatus() } }
        set { locked { write(newValue, to: statusURL) } }
    }
}

public struct SyncStatus: Codable, Equatable, Sendable {
    public var lastSync: Date?
    public var lastError: String?
    /// Writes the server refused for good (shown once, then cleared).
    public var failed: [String] = []
    public init() {}
}

/// Sends queued changes, then fetches a fresh snapshot.
public struct Syncer: Sendable {
    public let store: Store
    /// Seconds to wait for the server. Short in widgets and Siri, which have little time.
    public let timeout: TimeInterval

    public init(store: Store = .shared, timeout: TimeInterval = 20) {
        self.store = store
        self.timeout = timeout
    }

    public enum Outcome: Equatable, Sendable {
        case synced(sent: Int)
        case offline(String)
        case unpaired
        case notPaired
    }

    /// Send what's queued (oldest first) and download a fresh copy. Stops at the
    /// first network error and keeps the rest for later.
    @discardableResult
    public func sync(fetch: Bool = true) async -> Outcome {
        guard let creds = store.credentials else { return .notPaired }
        let api = APIClient(credentials: creds, timeout: timeout)
        var sent = 0
        var status = store.status
        for action in store.outbox {
            do {
                _ = try await api.send(action)
                store.updateOutbox { $0.removeAll { $0.id == action.id } }
                sent += 1
            } catch let e as APIError {
                if e == .unpaired { return markUnpaired(&status) }
                if e.isRetryable {
                    store.updateOutbox { list in
                        if let i = list.firstIndex(where: { $0.id == action.id }) {
                            list[i].attempts += 1
                            list[i].lastError = e.localizedDescription
                        }
                    }
                    status.lastError = e.localizedDescription
                    store.status = status
                    return .offline(e.localizedDescription)
                }
                // The server will never take this one ("Nobody called …"): drop it and say so.
                store.updateOutbox { $0.removeAll { $0.id == action.id } }
                status.failed.append("\(action.summary): \(e.localizedDescription)")
            } catch {
                status.lastError = error.localizedDescription
                store.status = status
                return .offline(error.localizedDescription)
            }
        }
        if fetch {
            do {
                store.saveSnapshot(try await api.snapshot())
            } catch let e as APIError {
                if e == .unpaired { return markUnpaired(&status) }
                status.lastError = e.localizedDescription
                store.status = status
                return .offline(e.localizedDescription)
            } catch {
                status.lastError = error.localizedDescription
                store.status = status
                return .offline(error.localizedDescription)
            }
        }
        status.lastSync = Date()
        status.lastError = nil
        store.status = status
        return .synced(sent: sent)
    }

    private func markUnpaired(_ status: inout SyncStatus) -> Outcome {
        status.lastError = APIError.unpaired.localizedDescription
        store.status = status
        return .unpaired
    }
}
