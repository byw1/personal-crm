import Foundation

/// What the server sends from `GET /api/mobile/snapshot` (apps/web/src/server/model/mobile.ts).
/// Kept on the phone, so the app, widgets and Siri all work offline.
public struct Snapshot: Codable, Equatable, Sendable {
    public var version: Int
    public var generatedAt: String
    public var today: String
    public var due: [DueRef]
    public var soon: [DueRef]
    public var reminders: [Reminder]
    public var dates: [UpcomingDate]
    public var people: [Person]

    public init(
        version: Int = 1, generatedAt: String, today: String, due: [DueRef] = [], soon: [DueRef] = [],
        reminders: [Reminder] = [], dates: [UpcomingDate] = [], people: [Person] = []
    ) {
        self.version = version
        self.generatedAt = generatedAt
        self.today = today
        self.due = due
        self.soon = soon
        self.reminders = reminders
        self.dates = dates
        self.people = people
    }

    public static let empty = Snapshot(generatedAt: "", today: "")

    public func person(_ id: String) -> Person? { people.first { $0.id == id } }

    /// Due people in order, most overdue first.
    public var duePeople: [Person] { due.compactMap { person($0.id) } }
    public var soonPeople: [Person] { soon.compactMap { person($0.id) } }

    public var generatedDate: Date? { ISODate.parse(generatedAt) }
}

public struct DueRef: Codable, Equatable, Sendable {
    public var id: String
    public var dueInDays: Int
    public init(id: String, dueInDays: Int) {
        self.id = id
        self.dueInDays = dueInDays
    }
}

public struct Reminder: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var dueOn: String
    public var lateBy: Int
    public var personId: String?
    public var personName: String?
}

public struct UpcomingDate: Codable, Equatable, Sendable {
    public var personId: String
    public var name: String
    public var kind: String
    public var label: String?
    public var daysAway: Int
}

/// A circle (Inner, Close, Network…) as the person list shows it.
public struct CircleInfo: Codable, Equatable, Sendable {
    public var name: String
    public var color: String
}

public struct Relation: Codable, Equatable, Sendable {
    /// What they are to the person: partner, spouse, child, parent, sibling, friend, colleague, other.
    public var kind: String
    public var label: String?
    public var name: String
    public var personId: String?
}

public struct ImportantDate: Codable, Equatable, Sendable {
    public var kind: String
    public var label: String?
    public var month: Int
    public var day: Int
    public var year: Int?
    public var daysAway: Int
}

public struct TalkingPoint: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var body: String
}

public struct Person: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var firstName: String
    public var lastName: String?
    public var nickname: String?
    public var summary: String?
    public var company: String?
    public var title: String?
    public var city: String?
    public var circle: CircleInfo?
    public var starred: Bool
    public var cadenceDays: Int?
    public var lastTouchAt: String?
    public var lastTouchKind: String?
    public var lastTouchNote: String?
    /// ok, soon, due or none.
    public var health: String
    public var dueInDays: Int?
    public var snoozedUntil: String?
    public var phone: String?
    public var email: String?
    public var howWeMet: String?
    public var relations: [Relation]
    public var dates: [ImportantDate]
    public var talkingPoints: [TalkingPoint]
    public var pinnedNote: String?

    public init(id: String, name: String, firstName: String, lastName: String? = nil, nickname: String? = nil,
                summary: String? = nil, company: String? = nil, title: String? = nil, city: String? = nil,
                circle: CircleInfo? = nil, starred: Bool = false, cadenceDays: Int? = nil,
                lastTouchAt: String? = nil, lastTouchKind: String? = nil, lastTouchNote: String? = nil,
                health: String = "none", dueInDays: Int? = nil, snoozedUntil: String? = nil,
                phone: String? = nil, email: String? = nil, howWeMet: String? = nil,
                relations: [Relation] = [], dates: [ImportantDate] = [], talkingPoints: [TalkingPoint] = [],
                pinnedNote: String? = nil) {
        self.id = id
        self.name = name
        self.firstName = firstName
        self.lastName = lastName
        self.nickname = nickname
        self.summary = summary
        self.company = company
        self.title = title
        self.city = city
        self.circle = circle
        self.starred = starred
        self.cadenceDays = cadenceDays
        self.lastTouchAt = lastTouchAt
        self.lastTouchKind = lastTouchKind
        self.lastTouchNote = lastTouchNote
        self.health = health
        self.dueInDays = dueInDays
        self.snoozedUntil = snoozedUntil
        self.phone = phone
        self.email = email
        self.howWeMet = howWeMet
        self.relations = relations
        self.dates = dates
        self.talkingPoints = talkingPoints
        self.pinnedNote = pinnedNote
    }

    /// What you call them: their nickname, else their first name.
    public var callName: String { (nickname?.isEmpty == false ? nickname : nil) ?? firstName }

    public var initials: String {
        let parts = name.split(separator: " ").prefix(2)
        let s = parts.compactMap { $0.first.map(String.init) }.joined()
        return s.isEmpty ? "?" : s.uppercased()
    }

    public var lastTouchDate: Date? { lastTouchAt.flatMap(ISODate.parse) }

    /// "Designer at Stripe", "Stripe", "Designer" or nil.
    public var role: String? {
        switch (title?.isEmpty == false ? title : nil, company?.isEmpty == false ? company : nil) {
        case let (t?, c?): return "\(t) at \(c)"
        case let (nil, c?): return c
        case let (t?, nil): return t
        default: return nil
        }
    }

    public var birthday: ImportantDate? { dates.first { $0.kind == "birthday" } }
}

/// The ways you can be in touch, as the server names them.
public enum TouchKind: String, Codable, CaseIterable, Sendable {
    case call, text, meet, video, email, social, other

    public var label: String {
        switch self {
        case .call: return "Call"
        case .text: return "Text"
        case .meet: return "Met up"
        case .video: return "Video call"
        case .email: return "Email"
        case .social: return "Social"
        case .other: return "Other"
        }
    }

    /// "called", "texted": for sentences like "You texted Sarah 3 days ago".
    public var pastTense: String {
        switch self {
        case .call: return "called"
        case .text: return "texted"
        case .meet: return "met up with"
        case .video: return "video called"
        case .email: return "emailed"
        case .social: return "messaged"
        case .other: return "were in touch with"
        }
    }

    public var symbol: String {
        switch self {
        case .call: return "phone.fill"
        case .text: return "message.fill"
        case .meet: return "cup.and.saucer.fill"
        case .video: return "video.fill"
        case .email: return "envelope.fill"
        case .social: return "at"
        case .other: return "checkmark"
        }
    }
}

/// ISO 8601 times from the server (`2026-12-16T08:44:40.123Z`), with or without milliseconds.
public enum ISODate {
    public static func parse(_ s: String) -> Date? {
        let a = ISO8601DateFormatter()
        a.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = a.date(from: s) { return d }
        let b = ISO8601DateFormatter()
        b.formatOptions = [.withInternetDateTime]
        return b.date(from: s)
    }

    public static func string(_ d: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: d)
    }
}
