import AppIntents
import BackgroundTasks
import CRMKit
import SwiftUI
import WidgetKit

@main
struct PersonalCRMApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(Theme.accent)
                .onOpenURL { model.open($0) }
                .task { await model.launch() }
        }
        .onChange(of: phase) { _, now in
            switch now {
            case .active: Task { await model.sync() }
            case .background: AppModel.scheduleRefresh()
            default: break
            }
        }
        .backgroundTask(.appRefresh(AppModel.refreshTask)) {
            await Syncer().sync()
            WidgetCenter.shared.reloadAllTimelines()
            AppModel.scheduleRefresh()
        }
    }
}

/// Siri phrases. Each must name the app; Siri learns people's names from
/// `PersonQuery.suggestedEntities` (refreshed after every sync).
struct CRMShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: LastTalkedIntent(),
            phrases: [
                "When did I last talk to \(\.$person) in \(.applicationName)",
                "When did I last see \(\.$person) in \(.applicationName)",
                "Last time I talked to \(\.$person) in \(.applicationName)",
            ],
            shortTitle: "Last talked",
            systemImageName: "clock"
        )
        AppShortcut(
            intent: AskIntent(),
            phrases: [
                "Ask \(.applicationName)",
                "Ask \(.applicationName) a question",
                "Ask \(.applicationName) about someone",
            ],
            shortTitle: "Ask",
            systemImageName: "questionmark.bubble"
        )
        AppShortcut(
            intent: AboutPersonIntent(),
            phrases: [
                "Tell me about \(\.$person) in \(.applicationName)",
                "Who is \(\.$person) in \(.applicationName)",
                "Brief me on \(\.$person) with \(.applicationName)",
            ],
            shortTitle: "About someone",
            systemImageName: "person.text.rectangle"
        )
        AppShortcut(
            intent: FamilyIntent(),
            phrases: [
                "\(\.$person)’s family in \(.applicationName)",
                "Who are \(\.$person)’s kids in \(.applicationName)",
            ],
            shortTitle: "Family",
            systemImageName: "figure.2.and.child.holdinghands"
        )
        AppShortcut(
            intent: WhoIsDueIntent(),
            phrases: [
                "Who’s due in \(.applicationName)",
                "Who should I reach out to in \(.applicationName)",
                "Who do I need to call in \(.applicationName)",
            ],
            shortTitle: "Who’s due",
            systemImageName: "person.2.wave.2"
        )
        AppShortcut(
            intent: LogTouchIntent(),
            phrases: [
                "Log a touch in \(.applicationName)",
                "Log a touch with \(\.$person) in \(.applicationName)",
                "I talked to \(\.$person) in \(.applicationName)",
            ],
            shortTitle: "Log a touch",
            systemImageName: "checkmark.circle"
        )
    }

    static var shortcutTileColor: ShortcutTileColor = .orange
}
