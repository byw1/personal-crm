import AppIntents
import CRMKit
import WidgetKit

// Siri, Shortcuts, Spotlight and the widgets' buttons all run these. They
// answer from the copy of the CRM on the phone, so they work offline and
// reply instantly; writes go into the queue and are sent straight away when
// the server is reachable.

struct PersonEntity: AppEntity, Identifiable {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Person"
    static var defaultQuery = PersonQuery()

    var id: String
    var name: String
    var subtitle: String?

    init(id: String, name: String, subtitle: String? = nil) {
        self.id = id
        self.name = name
        self.subtitle = subtitle
    }

    init(_ p: Person) {
        self.init(id: p.id, name: p.name, subtitle: p.role)
    }

    var displayRepresentation: DisplayRepresentation {
        if let subtitle {
            return DisplayRepresentation(title: "\(name)", subtitle: "\(subtitle)")
        }
        return DisplayRepresentation(title: "\(name)")
    }
}

struct PersonQuery: EntityStringQuery {
    func entities(for identifiers: [PersonEntity.ID]) async throws -> [PersonEntity] {
        let s = Store.shared.snapshot
        return identifiers.compactMap { s.person($0) }.map(PersonEntity.init)
    }

    func entities(matching string: String) async throws -> [PersonEntity] {
        PeopleFinder(Store.shared.snapshot.people).search(string).map(PersonEntity.init)
    }

    /// Who Siri knows by name for "When did I last talk to …": starred, due and
    /// recently seen people first.
    func suggestedEntities() async throws -> [PersonEntity] {
        let s = Store.shared.snapshot
        var seen = Set<String>()
        var out: [Person] = []
        let recent = s.people.filter { $0.lastTouchAt != nil }.sorted { ($0.lastTouchAt ?? "") > ($1.lastTouchAt ?? "") }
        for p in s.people.filter(\.starred) + s.duePeople + recent + s.people where seen.insert(p.id).inserted {
            out.append(p)
            if out.count >= 200 { break }
        }
        return out.map(PersonEntity.init)
    }
}

enum TouchKindOption: String, AppEnum {
    case call, text, meet, video, email, social, other

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Kind of touch"
    static var caseDisplayRepresentations: [TouchKindOption: DisplayRepresentation] = [
        .call: "Call", .text: "Text", .meet: "Met up", .video: "Video call",
        .email: "Email", .social: "Social", .other: "Other",
    ]

    var kind: TouchKind { TouchKind(rawValue: rawValue) ?? .other }
}

enum RelationOption: String, AppEnum {
    case kids, partner, spouse, parents, siblings

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Family member"
    static var caseDisplayRepresentations: [RelationOption: DisplayRepresentation] = [
        .kids: "Kids", .partner: "Partner", .spouse: "Spouse", .parents: "Parents", .siblings: "Siblings",
    ]
}

/// Answers without waiting on the network.
private func answerer() -> Answerer { Answerer(Store.shared.snapshot) }

private func notFound(_ person: PersonEntity) -> String {
    "I couldn’t find \(person.name) on this phone. Open the app to refresh."
}

struct LogTouchIntent: AppIntent {
    static var title: LocalizedStringResource = "Log a touch"
    static var description = IntentDescription("Note that you were in touch with someone. Resets their check-in clock.")

    @Parameter(title: "Person") var person: PersonEntity
    @Parameter(title: "How", default: .other) var kind: TouchKindOption
    @Parameter(title: "Note") var note: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Log \(\.$kind) with \(\.$person)") { \.$note }
    }

    init() {}

    init(person: PersonEntity, kind: TouchKindOption) {
        self.person = person
        self.kind = kind
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        Store.shared.enqueue(.logTouch(personId: person.id, name: person.name, kind: kind.kind, note: note))
        WidgetCenter.shared.reloadAllTimelines()
        // Send it now if the server answers quickly; otherwise it waits in the queue.
        _ = await Syncer(timeout: 6).sync(fetch: false)
        WidgetCenter.shared.reloadAllTimelines()
        let first = person.name.split(separator: " ").first.map(String.init) ?? person.name
        return .result(dialog: "Logged \(kind.kind == .other ? "a touch" : kind.kind.label.lowercased()) with \(first).")
    }
}

struct LastTalkedIntent: AppIntent {
    static var title: LocalizedStringResource = "When did I last talk to…"
    static var description = IntentDescription("Says when you were last in touch with someone, and how.")

    @Parameter(title: "Person") var person: PersonEntity

    static var parameterSummary: some ParameterSummary { Summary("When did I last talk to \(\.$person)") }

    func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<String> {
        guard let p = Store.shared.snapshot.person(person.id) else {
            return .result(value: notFound(person), dialog: "\(notFound(person))")
        }
        let text = answerer().lastTalked(p).text
        return .result(value: text, dialog: "\(text)")
    }
}

struct FamilyIntent: AppIntent {
    static var title: LocalizedStringResource = "Family of…"
    static var description = IntentDescription("Names someone’s kids, partner, parents or siblings.")

    @Parameter(title: "Person") var person: PersonEntity
    @Parameter(title: "Who", default: .kids) var relation: RelationOption

    static var parameterSummary: some ParameterSummary { Summary("\(\.$person)’s \(\.$relation)") }

    func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<String> {
        guard let p = Store.shared.snapshot.person(person.id) else {
            return .result(value: notFound(person), dialog: "\(notFound(person))")
        }
        let word: String
        switch relation {
        case .kids: word = "kids"
        case .partner: word = "partner"
        case .spouse: word = "spouse"
        case .parents: word = "parents"
        case .siblings: word = "siblings"
        }
        let text = answerer().family(p, word).text
        return .result(value: text, dialog: "\(text)")
    }
}

struct AboutPersonIntent: AppIntent {
    static var title: LocalizedStringResource = "About someone"
    static var description = IntentDescription("Who they are, their family, when you last talked and what to bring up.")

    @Parameter(title: "Person") var person: PersonEntity

    static var parameterSummary: some ParameterSummary { Summary("Tell me about \(\.$person)") }

    func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<String> {
        guard let p = Store.shared.snapshot.person(person.id) else {
            return .result(value: notFound(person), dialog: "\(notFound(person))")
        }
        let text = answerer().about(p).text
        return .result(value: text, dialog: "\(text)")
    }
}

struct WhoIsDueIntent: AppIntent {
    static var title: LocalizedStringResource = "Who’s due today"
    static var description = IntentDescription("The people you’re due to check in with, and today’s reminders.")

    func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<String> {
        let text = answerer().whoIsDue().text
        return .result(value: text, dialog: "\(text)")
    }
}

struct AskIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask about your people"
    static var description = IntentDescription(
        "Ask things like “When did I last talk to Sarah?”, “What’s Tom’s kid’s name?” or “When is Ana’s birthday?”"
    )

    @Parameter(title: "Question", requestValueDialog: "What do you want to know?")
    var question: String

    static var parameterSummary: some ParameterSummary { Summary("Ask \(\.$question)") }

    func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<String> {
        let text = answerer().answer(question).text
        return .result(value: text, dialog: "\(text)")
    }
}
