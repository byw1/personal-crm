import AppIntents
import BackgroundTasks
import CRMKit
import SwiftUI
import UIKit
import WidgetKit

/// The app's state: the phone's copy of the CRM plus what's on screen.
/// Every change goes into the queue first and shows at once; syncing sends
/// the queue and fetches a fresh copy in the background.
@MainActor
@Observable
final class AppModel {
    nonisolated static let refreshTask = "com.personal-crm.ios.refresh"

    enum Tab: Hashable { case today, people, ask, settings }

    let store: Store
    private(set) var snapshot: Snapshot
    private(set) var isPaired: Bool
    private(set) var status: SyncStatus
    private(set) var pending: [PendingAction]
    private(set) var syncing = false
    /// A short "Called Sarah" note at the bottom of the screen.
    var toast: String?
    var tab: Tab = .today
    var todayPath: [String] = []
    var peoplePath: [String] = []
    var pairingError: String?

    init(store: Store = .shared) {
        self.store = store
        snapshot = store.snapshot
        isPaired = store.isPaired
        status = store.status
        pending = store.outbox
    }

    /// Re-read what's on disk (a widget or the share sheet may have changed it).
    func reload() {
        store.reload()
        snapshot = store.snapshot
        isPaired = store.isPaired
        status = store.status
        pending = store.outbox
    }

    func launch() async {
        await pairFromLaunchArguments()
        if let screen = UserDefaults.standard.string(forKey: "CRMScreen") { showScreen(screen) }
        await sync()
    }

    func sync() async {
        reload()
        guard isPaired, !syncing else { return }
        syncing = true
        let outcome = await Syncer(store: store).sync()
        syncing = false
        reload()
        if outcome == .unpaired { isPaired = store.isPaired }
        if !status.failed.isEmpty {
            toast = status.failed.joined(separator: "\n")
            var s = status
            s.failed = []
            store.status = s
            status = s
        }
        WidgetCenter.shared.reloadAllTimelines()
        CRMShortcuts.updateAppShortcutParameters()
    }

    /// Queue a change, show it now, and send it.
    func perform(_ action: PendingAction, toast message: String? = nil) {
        store.enqueue(action)
        reload()
        toast = message ?? action.summary
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        WidgetCenter.shared.reloadAllTimelines()
        Task { await sync() }
    }

    func log(_ p: Person, _ kind: TouchKind, note: String? = nil, points: [String] = []) {
        perform(.logTouch(personId: p.id, name: p.name, kind: kind, note: note, talkingPointIds: points))
    }

    func snooze(_ p: Person, days: Int) {
        let day = Calendar.current.date(byAdding: .day, value: days, to: Date()) ?? Date()
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        perform(.snooze(personId: p.id, name: p.callName, until: f.string(from: day)),
                toast: "Snoozed \(p.callName) for \(Say.plural(days, "day"))")
    }

    func done(_ r: Reminder) {
        perform(.reminderDone(id: r.id, title: r.title))
    }

    // MARK: Pairing

    func pair(_ creds: Credentials) async {
        pairingError = nil
        let api = APIClient(credentials: creds, timeout: 15)
        do {
            _ = try await api.hello()
            store.credentials = creds
            try? await api.setDeviceName(Self.deviceName)
            reload()
            await sync()
        } catch {
            pairingError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    func pair(code: String) async {
        guard let creds = Credentials.parse(code) else {
            pairingError = "That doesn’t look like a pairing code. Make a new one on Settings → iPhone in the CRM."
            return
        }
        await pair(creds)
    }

    func signOut() {
        store.signOut()
        reload()
        WidgetCenter.shared.reloadAllTimelines()
    }

    static var deviceName: String {
        let model = UIDevice.current.model
        return model.isEmpty ? "iPhone" : model
    }

    /// For CI screenshots and testing: `-CRMServer http://… -CRMToken crmd_…`
    /// pairs on launch. The token still has to be a real one from the server.
    private func pairFromLaunchArguments() async {
        let d = UserDefaults.standard
        guard !isPaired, let server = d.string(forKey: "CRMServer"), let token = d.string(forKey: "CRMToken"),
              let creds = Credentials.parse("\(server) \(token)") else { return }
        await pair(creds)
    }

    private func showScreen(_ screen: String) {
        switch screen {
        case "people": tab = .people
        case "ask": tab = .ask
        case "settings": tab = .settings
        case "person":
            tab = .today
            if let first = snapshot.duePeople.first ?? snapshot.people.first { todayPath = [first.id] }
        default: tab = .today
        }
    }

    // MARK: Links

    /// `personalcrm://pair?…`, `personalcrm://person/<id>`, `personalcrm://today`.
    func open(_ url: URL) {
        guard url.scheme?.lowercased() == "personalcrm" else { return }
        switch url.host {
        case "pair": Task { await pair(code: url.absoluteString) }
        case "person":
            let id = url.lastPathComponent
            tab = .today
            todayPath = [id]
        case "people": tab = .people
        case "ask": tab = .ask
        default: tab = .today
        }
    }

    nonisolated static func scheduleRefresh() {
        let req = BGAppRefreshTaskRequest(identifier: refreshTask)
        req.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        try? BGTaskScheduler.shared.submit(req)
    }
}
