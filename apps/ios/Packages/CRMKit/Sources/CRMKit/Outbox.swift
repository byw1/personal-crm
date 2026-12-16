import Foundation

/// A change made on the phone, waiting to reach the server. Its `id` goes up
/// as the `clientId`, and the server runs each id once, so sending it again
/// after a dropped connection never doubles it.
public struct PendingAction: Codable, Equatable, Sendable, Identifiable {
    public enum Kind: String, Codable, Sendable {
        case logTouch, snooze, reminderDone, addPerson, addNote
    }

    public var id: String
    public var kind: Kind
    public var path: String
    public var fields: [String: JSONValue]
    public var createdAt: Date
    /// Shown in the app: "Called Sarah", "Added Jess Park".
    public var summary: String
    public var attempts: Int = 0
    public var lastError: String?

    public init(kind: Kind, path: String, fields: [String: JSONValue], summary: String,
                id: String = UUID().uuidString, createdAt: Date = Date()) {
        self.id = id
        self.kind = kind
        self.path = path
        self.fields = fields
        self.summary = summary
        self.createdAt = createdAt
    }

    public var body: [String: JSONValue] {
        var b = fields
        b["clientId"] = .string(id)
        return b
    }

    // MARK: The writes the app makes

    public static func logTouch(personId: String, name: String, kind: TouchKind, note: String? = nil,
                                talkingPointIds: [String] = [], at: Date = Date()) -> PendingAction {
        var f: [String: JSONValue] = [
            "personId": .string(personId),
            "kind": .string(kind.rawValue),
            "occurredAt": .string(ISODate.string(at)),
        ]
        if let note, !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { f["note"] = .string(note) }
        if !talkingPointIds.isEmpty { f["talkingPointIds"] = .array(talkingPointIds.map { .string($0) }) }
        let first = name.split(separator: " ").first.map(String.init) ?? name
        let summary = kind == .other ? "Logged \(first)" : "\(kind.pastTense.prefix(1).uppercased())\(kind.pastTense.dropFirst()) \(first)"
        return PendingAction(kind: .logTouch, path: "touches", fields: f, summary: summary, createdAt: at)
    }

    /// `until` is `YYYY-MM-DD`; nil wakes them now.
    public static func snooze(personId: String, name: String, until: String?) -> PendingAction {
        PendingAction(kind: .snooze, path: "people/\(personId)/snooze",
                      fields: ["until": until.map(JSONValue.string) ?? .null],
                      summary: until == nil ? "Woke \(name)" : "Snoozed \(name)")
    }

    public static func reminderDone(id: String, title: String) -> PendingAction {
        PendingAction(kind: .reminderDone, path: "reminders/\(id)/done", fields: [:], summary: "Done: \(title)")
    }

    public static func addPerson(_ fields: [String: String]) -> PendingAction {
        let clean = fields.filter { !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let who = clean["name"] ?? clean["email"] ?? clean["link"] ?? "someone"
        return PendingAction(kind: .addPerson, path: "people",
                             fields: clean.mapValues(JSONValue.string), summary: "Added \(who)")
    }

    public static func addNote(personId: String, name: String, body: String) -> PendingAction {
        PendingAction(kind: .addNote, path: "notes",
                      fields: ["personId": .string(personId), "body": .string(body)],
                      summary: "Note on \(name)")
    }
}

extension Snapshot {
    /// Shows a queued change straight away, before the server has it: a logged
    /// touch resets their clock and takes them off the due list, and so on.
    public mutating func apply(_ action: PendingAction, now: Date = Date()) {
        switch action.kind {
        case .logTouch:
            guard let id = action.fields["personId"]?.string,
                  let i = people.firstIndex(where: { $0.id == id }) else { return }
            let at = action.fields["occurredAt"]?.string ?? ISODate.string(now)
            if people[i].lastTouchAt.map({ $0 < at }) ?? true {
                people[i].lastTouchAt = at
                people[i].lastTouchKind = action.fields["kind"]?.string
                people[i].lastTouchNote = action.fields["note"]?.string
            }
            if case let .array(done)? = action.fields["talkingPointIds"] {
                let ids = Set(done.compactMap(\.string))
                people[i].talkingPoints.removeAll { ids.contains($0.id) }
            }
            if let cadence = people[i].cadenceDays, cadence > 0 {
                people[i].health = "ok"
                people[i].dueInDays = cadence
            }
            due.removeAll { $0.id == id }
            soon.removeAll { $0.id == id }
        case .snooze:
            guard let id = action.path.split(separator: "/").dropFirst().first.map(String.init),
                  let i = people.firstIndex(where: { $0.id == id }) else { return }
            if action.fields["until"]?.string != nil {
                people[i].health = people[i].cadenceDays == nil ? "none" : "ok"
                due.removeAll { $0.id == id }
                soon.removeAll { $0.id == id }
            }
        case .reminderDone:
            let id = action.path.split(separator: "/").dropFirst().first.map(String.init)
            reminders.removeAll { $0.id == id }
        case .addNote, .addPerson:
            break
        }
    }
}
