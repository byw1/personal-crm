import AppIntents
import CRMKit
import SwiftUI
import WidgetKit

@main
struct CRMWidgets: WidgetBundle {
    var body: some Widget {
        DueWidget()
        LockScreenWidget()
    }
}

struct DueEntry: TimelineEntry {
    let date: Date
    let due: [Person]
    let reminders: [Reminder]
    let soon: [Person]
    let paired: Bool

    static func current() -> DueEntry {
        let store = Store.shared
        store.reload()
        let s = store.snapshot
        return DueEntry(date: Date(), due: s.duePeople, reminders: s.reminders.filter { $0.lateBy >= 0 },
                        soon: s.soonPeople, paired: store.isPaired)
    }

    static let preview = DueEntry(
        date: Date(),
        due: [
            Person(id: "1", name: "Sarah Lindqvist", firstName: "Sarah", lastTouchAt: "2026-11-01T10:00:00Z",
                   lastTouchKind: "text", health: "due", dueInDays: -4),
            Person(id: "2", name: "Tom Okafor", firstName: "Tom", lastTouchAt: "2026-10-20T10:00:00Z",
                   lastTouchKind: "call", health: "due", dueInDays: -2),
            Person(id: "3", name: "Ana Ruiz", firstName: "Ana", health: "due", dueInDays: 0),
        ],
        reminders: [], soon: [], paired: true
    )
}

struct DueProvider: TimelineProvider {
    func placeholder(in context: Context) -> DueEntry { .preview }

    func getSnapshot(in context: Context, completion: @escaping (DueEntry) -> Void) {
        completion(context.isPreview ? .preview : .current())
    }

    /// Shows the copy on the phone at once, refreshing it from the server when
    /// it answers quickly. WidgetKit asks again about every half hour.
    func getTimeline(in context: Context, completion: @escaping (Timeline<DueEntry>) -> Void) {
        Task {
            _ = await Syncer(timeout: 8).sync()
            let next = Date().addingTimeInterval(30 * 60)
            completion(Timeline(entries: [.current()], policy: .after(next)))
        }
    }
}

// MARK: Home Screen

struct DueWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "DueToday", provider: DueProvider()) { entry in
            DueWidgetView(entry: entry)
                .containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
        }
        .configurationDisplayName("Due today")
        .description("Who to check in with. Tap the tick when you’ve been in touch.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct DueWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: DueEntry

    var body: some View {
        if !entry.paired {
            VStack(spacing: 6) {
                Mark(size: 36)
                Text("Open the app to pair it with your CRM").font(.caption).multilineTextAlignment(.center)
            }
            .widgetURL(URL(string: "personalcrm://today"))
        } else if family == .systemSmall {
            small
        } else {
            list(max: family == .systemLarge ? 6 : 3)
        }
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Mark(size: 22)
                Spacer()
            }
            Spacer(minLength: 0)
            Text("\(entry.due.count)")
                .font(.system(size: 40, weight: .bold, design: .rounded))
                .foregroundStyle(entry.due.isEmpty ? Theme.good : Theme.accent)
                .contentTransition(.numericText())
            Text(entry.due.isEmpty ? "All caught up" : "due today").font(.subheadline.weight(.medium))
            if let first = entry.due.first {
                Text(entry.due.count > 1 ? "\(first.callName) and \(entry.due.count - 1) more" : first.callName)
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(URL(string: "personalcrm://today"))
    }

    private func list(max: Int) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Mark(size: 18)
                Text(entry.due.isEmpty ? "All caught up" : "\(entry.due.count) due today")
                    .font(.subheadline.weight(.semibold))
                Spacer()
            }
            if entry.due.isEmpty {
                Spacer()
                Text(entry.soon.first.map { "Next up: \($0.name)" } ?? "Nobody to chase. Enjoy your day.")
                    .font(.subheadline).foregroundStyle(.secondary)
                Spacer()
            } else {
                ForEach(entry.due.prefix(max)) { p in
                    HStack(spacing: 10) {
                        Link(destination: URL(string: "personalcrm://person/\(p.id)")!) {
                            HStack(spacing: 10) {
                                Avatar(name: p.name, initials: p.initials, size: 28)
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(p.name).font(.subheadline.weight(.medium)).lineLimit(1)
                                    Text(detail(p)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                }
                            }
                        }
                        Spacer(minLength: 4)
                        Button(intent: LogTouchIntent(person: PersonEntity(p), kind: .other)) {
                            Image(systemName: "checkmark")
                                .font(.system(size: 13, weight: .bold))
                                .foregroundStyle(Theme.accent)
                                .frame(width: 30, height: 30)
                                .background(Theme.accent.opacity(0.14), in: Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Mark \(p.callName) as in touch")
                    }
                }
                if family == .systemLarge, !entry.reminders.isEmpty {
                    Divider()
                    ForEach(entry.reminders.prefix(3)) { r in
                        Label(r.title, systemImage: "bell").font(.caption).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
        }
    }

    private func detail(_ p: Person) -> String {
        if let d = p.lastTouchDate { return "Last \(Say.ago(d))" }
        return Say.due(p.dueInDays) ?? ""
    }
}

// MARK: Lock Screen

struct LockScreenWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "DueLockScreen", provider: DueProvider()) { entry in
            LockScreenView(entry: entry)
                .containerBackground(for: .widget) { Color.clear }
        }
        .configurationDisplayName("Due today")
        .description("How many people you’re due to check in with.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

struct LockScreenView: View {
    @Environment(\.widgetFamily) private var family
    let entry: DueEntry

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: -2) {
                        Text("\(entry.due.count)").font(.system(size: 22, weight: .bold, design: .rounded))
                        Text("due").font(.system(size: 10, weight: .medium))
                    }
                }
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text(entry.due.isEmpty ? "All caught up" : "\(entry.due.count) due today")
                        .font(.headline).widgetAccentable()
                    ForEach(entry.due.prefix(2)) { p in
                        Text(p.name).font(.caption).lineLimit(1)
                    }
                    if entry.due.isEmpty, let r = entry.reminders.first {
                        Text(r.title).font(.caption).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            default:
                Text(entry.due.isEmpty
                     ? "All caught up"
                     : "\(entry.due.count) due · \(Say.list(entry.due.prefix(2).map(\.callName)))")
            }
        }
        .widgetURL(URL(string: "personalcrm://today"))
    }
}
