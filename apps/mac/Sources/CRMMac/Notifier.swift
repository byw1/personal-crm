import AppKit
import UserNotifications

/// Shows the CRM's notifications (morning digest, reminders, birthdays) as
/// macOS notifications. The server decides what and when (quiet hours
/// included); the app asks `/api/local/notifications` on its 10-second tick,
/// shows what came back and acknowledges it so it's shown once. Clicking one
/// opens that page of the CRM in the browser. Buttons on one (Done,
/// Snooze, Text) go back to the server through `act`.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    /// Opens a path of the CRM, e.g. "/people/per_…".
    var open: ((String) -> Void)?
    /// A button was pressed: notification id and action ("done", "snooze", "text").
    var act: ((String, String) -> Void)?

    /// Categories registered so far, one per set of buttons.
    private var categories: [String: UNNotificationCategory] = [:]

    /// UNUserNotificationCenter needs a real app bundle; `swift run` has none.
    private var available: Bool { Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app" }
    private var center: UNUserNotificationCenter { UNUserNotificationCenter.current() }

    func start() {
        guard available else { return }
        center.delegate = self
    }

    /// Allowed to show notifications? Asks macOS the first time.
    func authorized() async -> Bool {
        guard available else { return false }
        let settings = await center.notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional:
            return true
        case .notDetermined:
            return (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        default:
            return false
        }
    }

    /// Show each one; returns the ids macOS accepted.
    func show(_ items: [CRMNotification]) async -> [String] {
        var shown: [String] = []
        for item in items {
            let content = UNMutableNotificationContent()
            content.title = item.title
            content.body = item.body
            content.sound = .default
            content.userInfo = ["url": item.url, "id": item.id]
            content.threadIdentifier = item.kind
            if let actions = item.actions, !actions.isEmpty {
                content.categoryIdentifier = category(for: actions)
            }
            let request = UNNotificationRequest(identifier: item.id, content: content, trigger: nil)
            do {
                try await center.add(request)
                shown.append(item.id)
            } catch {
                AppLog.info("Couldn't show a notification: \(error.localizedDescription)")
            }
        }
        return shown
    }

    /// The category for a set of buttons, registered with macOS the first time.
    private func category(for actions: [CRMNotificationAction]) -> String {
        let id = "crm." + actions.map(\.id).joined(separator: ".")
        if categories[id] == nil {
            let buttons = actions.map { a in
                // "Text" brings the app forward (it opens the send screen); the rest happen in the background.
                UNNotificationAction(
                    identifier: a.id,
                    title: a.title,
                    options: a.id == "text" ? [.foreground] : []
                )
            }
            categories[id] = UNNotificationCategory(
                identifier: id,
                actions: buttons,
                intentIdentifiers: [],
                options: []
            )
            center.setNotificationCategories(Set(categories.values))
        }
        return id
    }

    // Show banners even while the app's window is in front.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        let path = info["url"] as? String ?? "/"
        let id = info["id"] as? String ?? response.notification.request.identifier
        let action = response.actionIdentifier
        Task { @MainActor in
            if ["done", "snooze", "text"].contains(action) {
                self.act?(id, action)
            } else {
                self.open?(path)
            }
        }
        completionHandler()
    }
}
