import Foundation

/// Plain-English times that read well out loud (Siri) and in a widget.
public enum Say {
    /// "today", "yesterday", "3 days ago", "2 weeks ago", "about 4 months ago", "over a year ago".
    public static func ago(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)
        ).day ?? 0
        return daysAgo(days)
    }

    public static func daysAgo(_ days: Int) -> String {
        switch days {
        case ..<0: return "today"
        case 0: return "today"
        case 1: return "yesterday"
        case 2..<14: return "\(days) days ago"
        case 14..<60: return "\(days / 7) weeks ago"
        case 60..<365: return "about \(Int((Double(days) / 30.4).rounded())) months ago"
        case 365..<730: return "over a year ago"
        default: return "about \(days / 365) years ago"
        }
    }

    /// "today", "tomorrow", "in 5 days".
    public static func inDays(_ days: Int) -> String {
        switch days {
        case ..<1: return "today"
        case 1: return "tomorrow"
        default: return "in \(days) days"
        }
    }

    /// For a due person: "due today", "3 days overdue", "due in 2 days".
    public static func due(_ dueInDays: Int?) -> String? {
        guard let d = dueInDays else { return nil }
        if d == 0 { return "due today" }
        if d < 0 { return d == -1 ? "1 day overdue" : "\(-d) days overdue" }
        return d == 1 ? "due tomorrow" : "due in \(d) days"
    }

    /// "Mia", "Mia and Leo", "Mia, Leo and Ava".
    public static func list(_ items: [String]) -> String {
        switch items.count {
        case 0: return ""
        case 1: return items[0]
        default: return items.dropLast().joined(separator: ", ") + " and " + items.last!
        }
    }

    public static let months = ["January", "February", "March", "April", "May", "June", "July",
                                "August", "September", "October", "November", "December"]

    /// "March 4".
    public static func monthDay(_ month: Int, _ day: Int) -> String {
        guard (1...12).contains(month) else { return "\(month)/\(day)" }
        return "\(months[month - 1]) \(day)"
    }

    public static func plural(_ n: Int, _ one: String, _ many: String? = nil) -> String {
        n == 1 ? "1 \(one)" : "\(n) \(many ?? one + "s")"
    }
}
