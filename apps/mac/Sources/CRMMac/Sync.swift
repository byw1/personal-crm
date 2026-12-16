import AppKit
import Contacts
import EventKit
import Foundation

/// Reads Apple Contacts and the Mac's calendars (with the owner's
/// permission) and hands them to the CRM, which turns them into suggestions
/// on its Suggestions page. Nothing leaves this Mac: the only place this
/// sends anything is the CRM server on localhost.
///
/// Runs when a toggle is turned on, when Contacts or Calendar change, and
/// every 15 minutes (a meeting becomes "past" just by time passing).
@MainActor
final class SyncController: ObservableObject {
    enum Access: Equatable {
        case notAsked, granted, denied, restricted

        var label: String {
            switch self {
            case .notAsked: return "Not asked yet"
            case .granted: return "Allowed"
            case .denied: return "Not allowed"
            case .restricted: return "Blocked by this Mac’s settings"
            }
        }
    }

    struct Outcome: Equatable {
        var at: Date
        var text: String
        var ok: Bool
    }

    @Published private(set) var contactsAccess: Access = .notAsked
    @Published private(set) var calendarAccess: Access = .notAsked
    @Published private(set) var contactsResult: Outcome?
    @Published private(set) var calendarResult: Outcome?
    @Published private(set) var calendars: [CalendarChoice] = []
    @Published private(set) var status: SyncStatus?
    @Published private(set) var running = false

    struct CalendarChoice: Identifiable, Equatable {
        var id: String
        var title: String
        var source: String
        var color: NSColor
    }

    /// How far back to look for meetings.
    static let lookbackDays = 30
    /// How far ahead travel mode looks for trips on the calendar.
    static let tripLookaheadDays = 60

    private let contactStore = CNContactStore()
    private let eventStore = EKEventStore()
    private var api: (() -> LocalAPI?)?
    private var timer: Timer?
    private var pending: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []

    // MARK: Settings kept on this Mac

    var contactsOn: Bool {
        get { UserDefaults.standard.bool(forKey: "syncContacts") }
        set { UserDefaults.standard.set(newValue, forKey: "syncContacts"); objectWillChange.send() }
    }

    var calendarOn: Bool {
        get { UserDefaults.standard.bool(forKey: "syncCalendar") }
        set { UserDefaults.standard.set(newValue, forKey: "syncCalendar"); objectWillChange.send() }
    }

    /// Calendars left out (by identifier), e.g. a shared family calendar.
    var excludedCalendars: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: "syncCalendarExcluded") ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: "syncCalendarExcluded"); objectWillChange.send() }
    }

    // MARK: Life cycle

    /// `api` returns nil while the server isn't running.
    func start(api: @escaping () -> LocalAPI?) {
        self.api = api
        refreshAccess()
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .CNContactStoreDidChange, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.schedule(contacts: true, calendar: false) }
        })
        observers.append(center.addObserver(forName: .EKEventStoreChanged, object: eventStore, queue: .main) { [weak self] _ in
            Task { @MainActor in
                self?.loadCalendars()
                self?.schedule(contacts: false, calendar: true)
            }
        })
        timer = Timer.scheduledTimer(withTimeInterval: 15 * 60, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.syncNow() }
        }
        loadCalendars()
    }

    /// Changes come in bursts (an iCloud sync touches many cards): wait for quiet.
    private func schedule(contacts: Bool, calendar: Bool) {
        pending?.cancel()
        pending = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            guard !Task.isCancelled else { return }
            await self?.syncNow(contacts: contacts, calendar: calendar)
        }
    }

    // MARK: Permission

    func refreshAccess() {
        contactsAccess = Self.access(CNContactStore.authorizationStatus(for: .contacts))
        calendarAccess = Self.access(EKEventStore.authorizationStatus(for: .event))
    }

    private static func access(_ s: CNAuthorizationStatus) -> Access {
        switch s {
        case .authorized: return .granted
        case .denied: return .denied
        case .restricted: return .restricted
        case .notDetermined: return .notAsked
        @unknown default: return .granted // e.g. limited access: read what we're given
        }
    }

    private static func access(_ s: EKAuthorizationStatus) -> Access {
        switch s {
        case .notDetermined: return .notAsked
        case .denied: return .denied
        case .restricted: return .restricted
        default:
            // 3 is .authorized (.fullAccess on macOS 14+); 4 is macOS 14's
            // .writeOnly, which can't read events. By number, so this builds
            // for macOS 13 too.
            return s.rawValue == 4 ? .denied : .granted
        }
    }

    /// Turn Contacts sync on or off; turning on asks macOS for permission first.
    func setContacts(_ on: Bool) async {
        if on {
            if contactsAccess == .notAsked {
                _ = try? await contactStore.requestAccess(for: .contacts)
                refreshAccess()
            }
            guard contactsAccess == .granted else { contactsOn = false; return }
        }
        contactsOn = on
        if on { await syncNow(contacts: true, calendar: false) }
    }

    func setCalendar(_ on: Bool) async {
        if on {
            if calendarAccess == .notAsked {
                if #available(macOS 14.0, *) {
                    _ = try? await eventStore.requestFullAccessToEvents()
                } else {
                    _ = try? await eventStore.requestAccess(to: .event)
                }
                refreshAccess()
                eventStore.reset()
                loadCalendars()
            }
            guard calendarAccess == .granted else { calendarOn = false; return }
        }
        calendarOn = on
        if on { await syncNow(contacts: false, calendar: true) }
    }

    func setCalendar(_ id: String, included: Bool) {
        var ex = excludedCalendars
        if included { ex.remove(id) } else { ex.insert(id) }
        excludedCalendars = ex
        schedule(contacts: false, calendar: true)
    }

    private func loadCalendars() {
        guard calendarAccess == .granted else { calendars = []; return }
        calendars = eventStore.calendars(for: .event)
            .filter { $0.type != .birthday }
            .map { CalendarChoice(id: $0.calendarIdentifier, title: $0.title, source: $0.source?.title ?? "", color: $0.color) }
            .sorted { ($0.source, $0.title) < ($1.source, $1.title) }
    }

    // MARK: Syncing

    func syncNow(contacts: Bool = true, calendar: Bool = true) async {
        guard !running, let api = api?() else { return }
        refreshAccess()
        running = true
        defer { running = false }
        if contacts && contactsOn && contactsAccess == .granted {
            contactsResult = await run {
                let cards = try await Self.readContacts(self.contactStore)
                let r = try await api.post("contacts/sync", body: ContactsPayload(contacts: cards, complete: true), as: ContactsSyncResult.self)
                return "Read \(r.seen) contacts. \(r.pending) waiting for you."
            }
        }
        if calendar && calendarOn && calendarAccess == .granted {
            calendarResult = await run {
                let to = Date()
                let from = Calendar.current.date(byAdding: .day, value: -Self.lookbackDays, to: to)!
                let events = self.readEvents(from: from, to: to)
                let r = try await api.post("calendar/sync", body: CalendarPayload(events: events, from: Self.iso(from), to: Self.iso(to)), as: CalendarSyncResult.self)
                // Travel mode: upcoming events, so a trip to a city where people you know live shows up.
                // Best effort: an older server without this route just answers 404.
                let ahead = Calendar.current.date(byAdding: .day, value: Self.tripLookaheadDays, to: to)!
                let upcoming = self.readEvents(from: to, to: ahead).filter { $0.location != nil || $0.allDay }
                _ = try? await api.post("trips/sync", body: TripsPayload(events: upcoming), as: TripsSyncResult.self)
                var text = "Read \(r.seen) events from the last \(Self.lookbackDays) days."
                if r.logged > 0 { text += " Logged \(r.logged)." }
                text += " \(r.pending) waiting for you."
                return text
            }
        }
        status = try? await api.get("sync", as: SyncStatus.self)
    }

    func refreshStatus() async {
        guard let api = api?() else { return }
        status = try? await api.get("sync", as: SyncStatus.self)
    }

    private func run(_ work: () async throws -> String) async -> Outcome {
        do {
            return Outcome(at: Date(), text: try await work(), ok: true)
        } catch {
            AppLog.info("sync failed: \(error.localizedDescription)")
            return Outcome(at: Date(), text: error.localizedDescription, ok: false)
        }
    }

    // MARK: Apple Contacts → the CRM's import shape

    /// Enumerating is blocking, so it runs off the main thread. No notes:
    /// reading those needs an entitlement only Apple hands out.
    nonisolated static func readContacts(_ store: CNContactStore) async throws -> [ContactCard] {
        try await Task.detached(priority: .utility) {
            let keys = [
                CNContactTypeKey, CNContactGivenNameKey, CNContactMiddleNameKey, CNContactFamilyNameKey,
                CNContactNicknameKey, CNContactOrganizationNameKey, CNContactJobTitleKey,
                CNContactEmailAddressesKey, CNContactPhoneNumbersKey, CNContactUrlAddressesKey,
                CNContactSocialProfilesKey, CNContactPostalAddressesKey, CNContactBirthdayKey,
            ] as [CNKeyDescriptor]
            var out: [ContactCard] = []
            let request = CNContactFetchRequest(keysToFetch: keys)
            request.unifyResults = true
            try store.enumerateContacts(with: request) { c, _ in
                if let card = ContactCard(c) { out.append(card) }
            }
            return out
        }.value
    }

    // MARK: Calendar → events with attendees

    private func readEvents(from: Date, to: Date) -> [CalendarEventPayload] {
        let excluded = excludedCalendars
        let cals = eventStore.calendars(for: .event).filter { !excluded.contains($0.calendarIdentifier) && $0.type != .birthday }
        guard !cals.isEmpty else { return [] }
        let predicate = eventStore.predicateForEvents(withStart: from, end: to, calendars: cals)
        return eventStore.events(matching: predicate).compactMap { CalendarEventPayload($0) }
    }

    nonisolated static func iso(_ d: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: d)
    }
}

// MARK: - What the app sends

struct Detail: Codable, Equatable {
    var value: String
    var label: String?
}

struct Birthday: Codable, Equatable {
    var month: Int
    var day: Int
    var year: Int?
}

/// `ImportedContact` in packages/core/src/contacts.ts, plus the card's id.
struct ContactCard: Codable, Equatable {
    var id: String
    var firstName: String
    var lastName: String?
    var nickname: String?
    var company: String?
    var title: String?
    var emails: [Detail]
    var phones: [Detail]
    var links: [Detail]
    var addresses: [Detail]
    var city: String?
    var region: String?
    var country: String?
    var birthday: Birthday?
    var note: String? = nil
    var howWeMet: String? = nil
    var metOn: String? = nil
    var groups: [String] = []

    /// Nil for company cards and cards with no name.
    init?(_ c: CNContact) {
        guard c.contactType == .person else { return nil }
        let first = [c.givenName, c.middleName].map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " ")
        let last = c.familyName.trimmingCharacters(in: .whitespaces)
        if first.isEmpty && last.isEmpty { return nil }
        id = c.identifier
        // Someone filed under a last name only still needs a first name here.
        firstName = first.isEmpty ? last : first
        lastName = first.isEmpty || last.isEmpty ? nil : last
        nickname = c.nickname.nilIfEmpty
        company = c.organizationName.nilIfEmpty
        title = c.jobTitle.nilIfEmpty
        emails = c.emailAddresses.map { Detail(value: $0.value as String, label: Self.label($0.label)) }
        phones = c.phoneNumbers.map { Detail(value: $0.value.stringValue, label: Self.label($0.label)) }
        links = c.urlAddresses.map { Detail(value: $0.value as String, label: Self.label($0.label)) }
            + c.socialProfiles.compactMap { p in
                let s = p.value
                guard let url = s.urlString.nilIfEmpty else { return nil }
                return Detail(value: url, label: s.service.nilIfEmpty?.lowercased())
            }
        let formatter = CNPostalAddressFormatter()
        addresses = c.postalAddresses.compactMap { a in
            let text = formatter.string(from: a.value).replacingOccurrences(of: "\n", with: ", ").nilIfEmpty
            return text.map { Detail(value: $0, label: Self.label(a.label)) }
        }
        let home = c.postalAddresses.first { $0.label == CNLabelHome } ?? c.postalAddresses.first
        city = home?.value.city.nilIfEmpty
        region = home?.value.state.nilIfEmpty
        country = home?.value.country.nilIfEmpty
        if let b = c.birthday, let m = b.month, let d = b.day, m != NSDateComponentUndefined, d != NSDateComponentUndefined {
            let y = b.year.flatMap { $0 == NSDateComponentUndefined || $0 <= 1604 ? nil : $0 }
            birthday = Birthday(month: m, day: d, year: y)
        }
    }

    private static func label(_ raw: String?) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        return CNLabeledValue<NSString>.localizedString(forLabel: raw).lowercased().nilIfEmpty
    }
}

struct ContactsPayload: Encodable {
    var contacts: [ContactCard]
    var complete: Bool
}

struct Attendee: Codable, Equatable {
    var name: String?
    var email: String?
    var me: Bool
    var status: String
}

/// `CalendarEvent` in apps/web/src/server/model/sync.ts.
struct CalendarEventPayload: Codable, Equatable {
    var id: String
    var title: String
    var start: String
    var end: String
    var allDay: Bool
    var location: String?
    var url: String?
    var calendar: String?
    var attendees: [Attendee]

    init?(_ e: EKEvent) {
        guard let start = e.startDate, let end = e.endDate else { return nil }
        // Repeating events share an identifier; each occurrence is its own meeting.
        let base = e.calendarItemExternalIdentifier?.nilIfEmpty ?? e.calendarItemIdentifier
        id = "\(base)@\(Int(start.timeIntervalSince1970))"
        title = e.title ?? ""
        self.start = SyncController.iso(start)
        self.end = SyncController.iso(end)
        allDay = e.isAllDay
        location = e.location?.nilIfEmpty
        url = e.url?.absoluteString ?? Self.videoLink(in: e.notes)
        calendar = e.calendar?.title
        var people = (e.attendees ?? []).map(Self.attendee)
        if let organizer = e.organizer {
            let o = Self.attendee(organizer)
            if !people.contains(where: { $0.email != nil && $0.email == o.email }) { people.append(o) }
        }
        attendees = people
    }

    private static func attendee(_ p: EKParticipant) -> Attendee {
        var email: String?
        if p.url.scheme?.lowercased() == "mailto" {
            email = (p.url as NSURL).resourceSpecifier?.removingPercentEncoding?.nilIfEmpty
        }
        let status: String
        switch p.participantStatus {
        case .accepted: status = "accepted"
        case .declined: status = "declined"
        case .tentative: status = "tentative"
        case .pending: status = "pending"
        default: status = "unknown"
        }
        return Attendee(name: p.name?.nilIfEmpty, email: email, me: p.isCurrentUser, status: status)
    }

    /// Zoom, Meet, Teams… links often live in the notes rather than the URL field.
    private static func videoLink(in notes: String?) -> String? {
        guard let notes else { return nil }
        let pattern = #"https?://[^\s<>"]*(zoom\.us|meet\.google|teams\.microsoft|teams\.live|webex|facetime|whereby)[^\s<>"]*"#
        guard let range = notes.range(of: pattern, options: [.regularExpression, .caseInsensitive]) else { return nil }
        return String(notes[range])
    }
}

struct CalendarPayload: Encodable {
    var events: [CalendarEventPayload]
    var from: String
    var to: String
}

struct TripsPayload: Encodable {
    var events: [CalendarEventPayload]
}

// MARK: - What the server answers

struct TripsSyncResult: Codable, Equatable {
    var seen: Int
    var trips: Int
}

struct ContactsSyncResult: Codable, Equatable {
    var seen: Int
    var linked: Int
    var changed: Int
    var pending: Int
}

struct CalendarSyncResult: Codable, Equatable {
    var seen: Int
    var matched: Int
    var changed: Int
    var logged: Int
    var pending: Int
}

struct SyncStatus: Codable, Equatable {
    struct Run: Codable, Equatable { var at: String; var seen: Int; var pending: Int }
    struct Pending: Codable, Equatable {
        var contact_new: Int
        var contact_update: Int
        var meeting: Int
        var total: Int
    }
    struct Settings: Codable, Equatable { var autoLogMeetings: Bool; var maxAttendees: Int }
    var settings: Settings
    var contacts: Run?
    var calendar: Run?
    var pending: Pending
}

extension String {
    var nilIfEmpty: String? {
        let t = trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}
