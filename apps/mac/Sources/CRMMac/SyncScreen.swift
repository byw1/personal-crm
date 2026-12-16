import AppKit
import SwiftUI

/// Contacts & Calendar: turn on reading Apple Contacts and the Mac's
/// calendars, pick calendars, see what the last sync found.
struct SyncScreen: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var sync: SyncController

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            PageHeader(
                title: "Contacts & Calendar",
                subtitle: "Bring in people from Apple Contacts and meetings from your calendar. You review everything before it changes."
            )

            if let pending = sync.status?.pending, pending.total > 0 {
                Card(title: "Waiting for you", systemImage: "tray.full") {
                    HStack {
                        Text(Self.pendingText(pending)).font(.title3.weight(.semibold))
                        Spacer()
                        Button { model.openCRM("suggestions") } label: {
                            Label("Review in \(Brand.name)", systemImage: "arrow.up.right.square")
                        }
                        .buttonStyle(.primary)
                    }
                }
            }

            Card(title: "Apple Contacts", systemImage: "person.crop.circle") {
                Toggle(isOn: Binding(get: { sync.contactsOn }, set: { on in Task { await sync.setContacts(on) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Keep people in step with Contacts").font(.headline)
                        Text("Suggests new people to add and details to fill in (emails, phones, addresses, job, birthday). Never deletes or overwrites anything.")
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .toggleStyle(.switch)
                accessRow(sync.contactsAccess, pane: "Privacy_Contacts")
                if let r = sync.contactsResult { resultRow(r) }
                else if let run = sync.status?.contacts { InfoRow(label: "Last sync") { Text(Format.ago(run.at)) } }
            }

            Card(title: "Calendar", systemImage: "calendar") {
                Toggle(isOn: Binding(get: { sync.calendarOn }, set: { on in Task { await sync.setCalendar(on) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Suggest logging meetings").font(.headline)
                        Text("After a meeting with people who are in \(Brand.name) (matched by email), it shows up to log as “Met”. Reads the last \(SyncController.lookbackDays) days from every calendar on this Mac: iCloud, Google, Exchange. It also looks \(SyncController.tripLookaheadDays) days ahead for trips, for travel mode.")
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .toggleStyle(.switch)
                accessRow(sync.calendarAccess, pane: "Privacy_Calendars")
                if let r = sync.calendarResult { resultRow(r) }
                else if let run = sync.status?.calendar { InfoRow(label: "Last sync") { Text(Format.ago(run.at)) } }
                if sync.calendarOn, let s = sync.status?.settings {
                    Text(s.autoLogMeetings
                         ? "Meetings are logged by themselves. Change that on the Suggestions page."
                         : "Meetings wait for you on the Suggestions page. You can have them logged by themselves there.")
                        .font(.callout).foregroundStyle(.secondary)
                }
            }

            PhotosCard()

            if sync.calendarOn && !sync.calendars.isEmpty {
                Card(title: "Calendars to read", systemImage: "checklist") {
                    ForEach(sync.calendars) { c in
                        Toggle(isOn: Binding(
                            get: { !sync.excludedCalendars.contains(c.id) },
                            set: { sync.setCalendar(c.id, included: $0) }
                        )) {
                            HStack(spacing: 8) {
                                Circle().fill(Color(nsColor: c.color)).frame(width: 10, height: 10)
                                Text(c.title)
                                if !c.source.isEmpty { Text(c.source).foregroundStyle(.secondary) }
                            }
                        }
                    }
                }
            }

            HStack {
                Button { Task { await sync.syncNow() } } label: {
                    Label(sync.running ? "Syncing…" : "Sync now", systemImage: "arrow.triangle.2.circlepath")
                }
                .disabled(sync.running || !(sync.contactsOn || sync.calendarOn))
                Spacer()
                Text("Everything stays on this Mac.").font(.callout).foregroundStyle(.secondary)
            }
        }
        .onAppear {
            sync.refreshAccess()
            Task { await sync.refreshStatus() }
        }
    }

    @ViewBuilder
    private func accessRow(_ access: SyncController.Access, pane: String) -> some View {
        if access == .denied || access == .restricted {
            HStack {
                StatusDot(tone: .bad)
                Text("macOS isn’t letting \(Brand.name) read this (\(access.label.lowercased())).")
                Spacer()
                Button("Open Privacy settings") {
                    NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)")!)
                }
            }
            .font(.callout)
        }
    }

    private func resultRow(_ r: SyncController.Outcome) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            StatusDot(tone: r.ok ? .good : .bad)
            Text("\(Format.ago(r.at)): \(r.text)")
                .font(.callout)
                .foregroundStyle(r.ok ? Color.secondary : Theme.bad)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    static func pendingText(_ p: SyncStatus.Pending) -> String {
        var parts: [String] = []
        if p.meeting > 0 { parts.append("\(p.meeting) meeting\(p.meeting == 1 ? "" : "s") to log") }
        if p.contact_update > 0 { parts.append("\(p.contact_update) \(p.contact_update == 1 ? "person" : "people") to fill in") }
        if p.contact_new > 0 { parts.append("\(p.contact_new) new from Contacts") }
        return parts.joined(separator: ", ")
    }
}
