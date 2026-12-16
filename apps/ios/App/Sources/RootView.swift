import CRMKit
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        Group {
            if model.isPaired {
                TabView(selection: $model.tab) {
                    NavigationStack(path: $model.todayPath) {
                        TodayView().personDestination()
                    }
                    .tabItem { Label("Today", systemImage: "sun.max") }
                    .tag(AppModel.Tab.today)

                    NavigationStack(path: $model.peoplePath) {
                        PeopleView().personDestination()
                    }
                    .tabItem { Label("People", systemImage: "person.2") }
                    .tag(AppModel.Tab.people)

                    NavigationStack {
                        AskView()
                    }
                    .tabItem { Label("Ask", systemImage: "questionmark.bubble") }
                    .tag(AppModel.Tab.ask)

                    NavigationStack {
                        SettingsView()
                    }
                    .tabItem { Label("Settings", systemImage: "gearshape") }
                    .tag(AppModel.Tab.settings)
                }
                .overlay(alignment: .bottom) { Toast() }
            } else {
                PairView()
            }
        }
    }
}

extension View {
    func personDestination() -> some View {
        navigationDestination(for: String.self) { PersonView(id: $0) }
    }
}

/// "Called Sarah" for two seconds, above the tab bar.
struct Toast: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let text = model.toast {
            Text(text)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.white)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Color.black.opacity(0.85), in: Capsule())
                .padding(.bottom, 60)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .task(id: text) {
                    try? await Task.sleep(for: .seconds(2.2))
                    withAnimation { model.toast = nil }
                }
                .accessibilityAddTraits(.updatesFrequently)
        }
    }
}

/// One person in a list: avatar, name, and a line about where things stand.
struct PersonRow: View {
    let person: Person
    var detail: String? = nil

    var body: some View {
        HStack(spacing: 12) {
            ZStack(alignment: .bottomTrailing) {
                Avatar(name: person.name, initials: person.initials)
                if person.health == "due" || person.health == "soon" {
                    Circle().fill(Theme.health(person.health))
                        .frame(width: 11, height: 11)
                        .overlay(Circle().stroke(Color(uiColor: .systemBackground), lineWidth: 2))
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(person.name).font(.body.weight(.medium)).lineLimit(1)
                    if person.starred {
                        Image(systemName: "star.fill").font(.caption2).foregroundStyle(Theme.warn)
                            .accessibilityLabel("Starred")
                    }
                }
                if let line = detail ?? PersonRow.line(person) {
                    Text(line).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }

    static func line(_ p: Person) -> String? {
        var parts: [String] = []
        if let due = p.health == "due" || p.health == "soon" ? Say.due(p.dueInDays) : nil { parts.append(due) }
        if let d = p.lastTouchDate {
            let kind = p.lastTouchKind.flatMap(TouchKind.init(rawValue:))
            parts.append("\(kind.map { $0 == .other ? "in touch" : $0.pastTense } ?? "in touch") \(Say.ago(d))"
                .replacingOccurrences(of: " with", with: ""))
        } else if let role = p.role {
            parts.append(role)
        }
        return parts.isEmpty ? p.role : parts.joined(separator: " · ")
    }
}

/// Sync state for toolbars: spinner, queued count, or a cloud.
struct SyncBadge: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Button {
            Task { await model.sync() }
        } label: {
            if model.syncing {
                ProgressView()
            } else if !model.pending.isEmpty {
                Label("\(model.pending.count) waiting to send", systemImage: "icloud.and.arrow.up")
                    .labelStyle(.iconOnly)
                    .overlay(alignment: .topTrailing) {
                        Text("\(model.pending.count)").font(.system(size: 10, weight: .bold))
                            .foregroundStyle(.white).padding(3).background(Theme.accent, in: Circle())
                            .offset(x: 8, y: -6)
                    }
            } else if model.status.lastError != nil {
                Label("Offline", systemImage: "icloud.slash").labelStyle(.iconOnly).foregroundStyle(.secondary)
            } else {
                Label("Synced", systemImage: "checkmark.icloud").labelStyle(.iconOnly).foregroundStyle(.secondary)
            }
        }
        .accessibilityHint("Syncs with your CRM now")
    }
}
