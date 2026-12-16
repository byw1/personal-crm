import Foundation

/// What Siri (and the app's Ask box) says back.
public struct Answer: Equatable, Sendable {
    public var text: String
    public var personId: String?
    public init(_ text: String, personId: String? = nil) {
        self.text = text
        self.personId = personId
    }
}

/// Finds people by what you call them: "Sarah", "sarah lindqvist", a nickname.
public struct PeopleFinder: Sendable {
    public let people: [Person]
    public init(_ people: [Person]) { self.people = people }

    static func fold(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .replacingOccurrences(of: "’", with: "'")
            .lowercased()
    }

    static func words(_ s: String) -> [String] {
        fold(s).split(whereSeparator: { !$0.isLetter && !$0.isNumber && $0 != "-" }).map(String.init)
    }

    /// Names someone goes by, as word lists: "sarah lindqvist", "sarah", "sal lindqvist", "sal".
    static func names(_ p: Person) -> [[String]] {
        var out: [[String]] = [words(p.name), words(p.firstName)]
        if let n = p.nickname, !n.isEmpty {
            out.append(words(n))
            if let l = p.lastName { out.append(words("\(n) \(l)")) }
        }
        return out.filter { !$0.isEmpty }
    }

    /// Best matches for a typed or spoken name, best first.
    public func search(_ query: String, limit: Int = 20) -> [Person] {
        let q = Self.words(query)
        guard !q.isEmpty else { return [] }
        let scored: [(Person, Int)] = people.compactMap { p in
            let full = Self.words(p.name)
            let all = Self.names(p).flatMap { $0 }
            if Self.names(p).contains(q) { return (p, q == full ? 100 : 90) }
            // Every typed word starts one of their names: "sar lin", "tom".
            if q.allSatisfy({ w in all.contains { $0.hasPrefix(w) } }) { return (p, 50) }
            return nil
        }
        return scored.sorted { a, b in
            if a.1 != b.1 { return a.1 > b.1 }
            return Self.rank(a.0, b.0)
        }.prefix(limit).map(\.0)
    }

    /// When two people share a name, the one you're closest to wins: starred,
    /// then most recently in touch.
    static func rank(_ a: Person, _ b: Person) -> Bool {
        if a.starred != b.starred { return a.starred }
        let ta = a.lastTouchAt ?? "", tb = b.lastTouchAt ?? ""
        if ta != tb { return ta > tb }
        return a.name < b.name
    }

    /// The person a sentence is about: the longest name in it.
    /// "when did I last talk to sarah" → Sarah; "what's tom's kid's name" → Tom.
    public func mentioned(in sentence: String, prefer: ((Person) -> Bool)? = nil) -> Person? {
        // "Tom's" → "tom", so a possessive still matches.
        let text = Self.words(sentence.replacingOccurrences(of: "'s", with: "")
            .replacingOccurrences(of: "’s", with: ""))
        guard !text.isEmpty else { return nil }
        var best: (Person, Int, Bool)?
        for p in people {
            for n in Self.names(p) where n.count <= text.count {
                for start in 0...(text.count - n.count) where Array(text[start..<start + n.count]) == n {
                    let fits = prefer?(p) ?? true
                    let isBetter: Bool
                    if let b = best {
                        isBetter = n.count > b.1
                            || (n.count == b.1 && fits && !b.2)
                            || (n.count == b.1 && fits == b.2 && Self.rank(p, b.0))
                    } else { isBetter = true }
                    if isBetter { best = (p, n.count, fits) }
                }
            }
        }
        return best?.0
    }
}

/// Answers questions about your people from the phone's copy, so Siri can
/// reply offline and in a fraction of a second.
public struct Answerer: Sendable {
    public let snapshot: Snapshot
    public let now: Date
    let finder: PeopleFinder

    public init(_ snapshot: Snapshot, now: Date = Date()) {
        self.snapshot = snapshot
        self.now = now
        self.finder = PeopleFinder(snapshot.people)
    }

    // MARK: Free-form questions

    /// "When did I last talk to Sarah?", "What's Tom's kid's name?",
    /// "When is Ana's birthday?", "Where does Lee work?", "Who's due?",
    /// "Tell me about Sarah".
    public func answer(_ question: String) -> Answer {
        let q = PeopleFinder.fold(question)
        let words = Set(PeopleFinder.words(question))

        if q.contains("due") || q.contains("should i") || q.contains("reach out") || q.contains("catch up")
            || q.contains("who to") {
            if finder.mentioned(in: question) == nil { return whoIsDue() }
        }
        if q.contains("birthday") && finder.mentioned(in: question) == nil
            && (q.contains("coming") || q.contains("upcoming") || q.contains("soon") || q.contains("next")) {
            return upcomingBirthdays()
        }

        // Two Toms? For "Tom's kids", pick the Tom who has kids saved.
        let relation = Self.relationWord(in: words)
        let prefer: ((Person) -> Bool)? = relation.map { word in
            let kind = Self.relationWords[word] ?? word
            return { p in p.relations.contains { $0.kind == kind || (kind == "spouse" && $0.kind == "partner") } }
        } ?? (q.contains("birthday") ? { $0.birthday != nil } : nil)
        guard let person = finder.mentioned(in: question, prefer: prefer) else {
            let name = guessName(question)
            return Answer(name.map { "I couldn’t find anyone called \($0) in your CRM." }
                ?? "Ask about someone by name, like “When did I last talk to Sarah?”")
        }

        if q.contains("last") || q.contains("talk") || q.contains("spoke") || q.contains("speak")
            || q.contains("heard") || q.contains("seen") || q.contains("saw") {
            if !(q.contains("name") || q.contains("birthday")) { return lastTalked(person) }
        }
        if let relation { return family(person, relation) }
        if q.contains("birthday") || q.contains("born") { return birthday(person) }
        if q.contains("work") || q.contains("job") || q.contains("company") || q.contains("do for") {
            return work(person)
        }
        if q.contains("how did we meet") || q.contains("how we met") || q.contains("meet") || q.contains("met") {
            return howWeMet(person)
        }
        if q.contains("bring up") || q.contains("talking point") || q.contains("ask") && q.contains("about") {
            return talkingPoints(person)
        }
        return about(person)
    }

    /// The first capitalised word that isn't a question word, for "I couldn't find Zed".
    func guessName(_ question: String) -> String? {
        let skip: Set<String> = ["When", "What", "What's", "Whats", "Who", "Who's", "Where", "Tell", "How", "Is",
                                 "Did", "I", "Does", "Do", "Siri", "Hey", "Ask"]
        return question.split(separator: " ").map(String.init)
            .map { $0.replacingOccurrences(of: "'s", with: "").replacingOccurrences(of: "’s", with: "")
                .trimmingCharacters(in: .punctuationCharacters) }
            .first { w in w.first?.isUppercase == true && !skip.contains(w) }
    }

    // MARK: Relations

    /// Spoken words for each kind the server stores.
    static let relationWords: [String: String] = [
        "kid": "child", "kids": "child", "child": "child", "children": "child", "son": "child",
        "sons": "child", "daughter": "child", "daughters": "child", "baby": "child",
        "wife": "spouse", "husband": "spouse", "spouse": "spouse",
        "partner": "partner", "girlfriend": "partner", "boyfriend": "partner", "fiance": "partner",
        "fiancee": "partner",
        "mom": "parent", "mum": "parent", "mother": "parent", "dad": "parent", "father": "parent",
        "parent": "parent", "parents": "parent",
        "brother": "sibling", "sister": "sibling", "sibling": "sibling", "siblings": "sibling",
        "brothers": "sibling", "sisters": "sibling",
    ]

    static func relationWord(in words: Set<String>) -> String? {
        // Prefer the most specific word if a sentence has two.
        for w in ["son", "daughter", "wife", "husband", "girlfriend", "boyfriend", "mom", "mum", "mother",
                  "dad", "father", "brother", "sister"] where words.contains(w) { return w }
        return words.first { relationWords[$0] != nil }
    }

    /// "Tom's kids are Mia and Leo." Also takes "child", "partner"… directly.
    public func family(_ p: Person, _ word: String) -> Answer {
        let kind = Self.relationWords[word] ?? word
        var hits = p.relations.filter { r in
            r.kind == kind || (kind == "spouse" && r.kind == "partner") || (kind == "partner" && r.kind == "spouse")
        }
        // "son"/"daughter": use the label if it says so, but don't drop anyone unlabelled.
        if ["son", "daughter", "wife", "husband", "mom", "mother", "dad", "father", "brother", "sister"]
            .contains(word) {
            let narrowed = hits.filter { ($0.label ?? "").lowercased().contains(word) }
            if !narrowed.isEmpty { hits = narrowed }
        }
        let who = p.callName
        let names = hits.map(\.name)
        guard !names.isEmpty else {
            let spoken = Self.spokenRelation(kind, plural: false)
            return Answer("I don’t have \(who)’s \(spoken) saved yet. Add it on their page.", personId: p.id)
        }
        let noun = Self.spokenRelation(kind, plural: names.count > 1, word: word)
        let verb = names.count > 1 ? "are" : "is"
        return Answer("\(who)’s \(noun) \(verb) \(Say.list(names)).", personId: p.id)
    }

    static func spokenRelation(_ kind: String, plural: Bool, word: String? = nil) -> String {
        if let word, ["son", "daughter", "wife", "husband", "mom", "mum", "mother", "dad", "father", "brother",
                      "sister", "girlfriend", "boyfriend"].contains(word) {
            return plural ? word + "s" : word
        }
        switch kind {
        case "child": return plural ? "kids" : "kid"
        case "spouse": return plural ? "spouses" : "spouse"
        case "partner": return plural ? "partners" : "partner"
        case "parent": return plural ? "parents" : "parent"
        case "sibling": return plural ? "siblings" : "sibling"
        default: return plural ? "\(kind)s" : kind
        }
    }

    // MARK: Single answers (the Siri intents call these directly)

    public func lastTalked(_ p: Person) -> Answer {
        guard let date = p.lastTouchDate else {
            return Answer("You haven’t logged anything with \(p.callName) yet.", personId: p.id)
        }
        let when = Say.ago(date, now: now)
        let kind = p.lastTouchKind.flatMap(TouchKind.init(rawValue:))
        var text: String
        if let kind, kind != .other {
            text = "You \(kind.pastTense) \(p.callName) \(when)"
        } else {
            text = "You were last in touch with \(p.callName) \(when)"
        }
        if let note = p.lastTouchNote, !note.isEmpty {
            text += ": “\(note)”"
            if !".!?".contains(note.last!) { text += "." }
        } else {
            text += "."
        }
        if p.health == "due" { text += " They’re due for a check-in." }
        return Answer(text, personId: p.id)
    }

    public func birthday(_ p: Person) -> Answer {
        guard let b = p.birthday else {
            return Answer("I don’t have \(p.callName)’s birthday.", personId: p.id)
        }
        var text = "\(p.callName)’s birthday is \(Say.monthDay(b.month, b.day))"
        if b.daysAway == 0 { text += ", and that’s today" }
        else if b.daysAway <= 30 { text += ", \(Say.inDays(b.daysAway))" }
        if let y = b.year, let thisYear = Calendar.current.dateComponents([.year], from: now).year {
            let turning = thisYear - y + ((b.daysAway > 0 && Self.passedThisYear(b, now: now)) ? 1 : 0)
            if turning > 0 && turning < 120 { text += ". They’ll be \(turning)" }
        }
        return Answer(text + ".", personId: p.id)
    }

    /// The birthday already happened this calendar year, so the next one is next year.
    static func passedThisYear(_ d: ImportantDate, now: Date) -> Bool {
        let c = Calendar.current.dateComponents([.month, .day], from: now)
        return (d.month, d.day) < (c.month ?? 1, c.day ?? 1)
    }

    public func work(_ p: Person) -> Answer {
        if let role = p.role { return Answer("\(p.callName) is \(Self.article(role))\(role).", personId: p.id) }
        return Answer("I don’t know where \(p.callName) works.", personId: p.id)
    }

    static func article(_ role: String) -> String {
        // "a Designer at Stripe" reads oddly for a company alone ("Stripe").
        guard role.contains(" at ") else { return "at " }
        let first = role.lowercased().first ?? "x"
        return "aeiou".contains(first) ? "an " : "a "
    }

    public func howWeMet(_ p: Person) -> Answer {
        if let h = p.howWeMet, !h.isEmpty { return Answer("You met \(p.callName): \(h)", personId: p.id) }
        return Answer("You haven’t noted how you met \(p.callName).", personId: p.id)
    }

    public func talkingPoints(_ p: Person) -> Answer {
        let points = p.talkingPoints.map(\.body)
        if points.isEmpty { return Answer("Nothing saved to bring up with \(p.callName).", personId: p.id) }
        return Answer("To bring up with \(p.callName): \(Say.list(points)).", personId: p.id)
    }

    /// A few sentences: who they are, family, last touch, birthday if soon.
    public func about(_ p: Person) -> Answer {
        var parts: [String] = []
        if let s = p.summary, !s.isEmpty { parts.append("\(p.name): \(s.hasSuffix(".") ? s : s + ".")") }
        else if let role = p.role { parts.append("\(p.name) is \(Self.article(role))\(role).") }
        else { parts.append("\(p.name).") }
        if let city = p.city, !city.isEmpty, !(p.summary ?? "").contains(city) { parts.append("Lives in \(city).") }
        let family = p.relations.filter { ["partner", "spouse", "child"].contains($0.kind) }
        if !family.isEmpty {
            let partner = family.filter { $0.kind != "child" }.map(\.name)
            let kids = family.filter { $0.kind == "child" }.map(\.name)
            var f: [String] = []
            if !partner.isEmpty { f.append("partner \(Say.list(partner))") }
            if !kids.isEmpty { f.append("\(kids.count == 1 ? "kid" : "kids") \(Say.list(kids))") }
            parts.append("Family: \(f.joined(separator: "; ")).")
        }
        parts.append(lastTalked(p).text)
        if let b = p.birthday, b.daysAway <= 30 { parts.append(birthday(p).text) }
        if !p.talkingPoints.isEmpty { parts.append(talkingPoints(p).text) }
        return Answer(parts.joined(separator: " "), personId: p.id)
    }

    public func whoIsDue() -> Answer {
        let due = snapshot.duePeople
        let reminders = snapshot.reminders.filter { $0.lateBy >= 0 }
        if due.isEmpty && reminders.isEmpty { return Answer("You’re all caught up. Nobody is due today.") }
        var parts: [String] = []
        if !due.isEmpty {
            let names = due.prefix(5).map(\.callName)
            let more = due.count > 5 ? " and \(due.count - 5) more" : ""
            parts.append("\(Say.plural(due.count, "person", "people")) \(due.count == 1 ? "is" : "are") due: \(Say.list(Array(names)))\(more).")
        }
        if !reminders.isEmpty {
            parts.append("\(Say.plural(reminders.count, "reminder")): \(Say.list(reminders.prefix(3).map(\.title))).")
        }
        return Answer(parts.joined(separator: " "))
    }

    public func upcomingBirthdays() -> Answer {
        let b = snapshot.dates.filter { $0.kind == "birthday" }
        if b.isEmpty { return Answer("No birthdays in the next two weeks.") }
        let items = b.prefix(4).map { "\($0.name) \(Say.inDays($0.daysAway))" }
        return Answer("Birthdays coming up: \(Say.list(items)).")
    }
}
