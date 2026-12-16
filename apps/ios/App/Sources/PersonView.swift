import CRMKit
import SwiftUI

/// Someone's page: one-tap call, text and log, then what you need before you
/// talk: family, what to bring up, the last touch, dates and notes.
struct PersonView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let id: String
    @State private var logging: Person?
    @State private var noting = false
    @State private var timeline: [TimelineItem] = []

    var body: some View {
        if let p = model.snapshot.person(id) {
            content(p)
        } else {
            ContentUnavailableView("Not on this phone yet", systemImage: "person.crop.circle.badge.questionmark",
                                   description: Text("Pull to refresh on Today, then try again."))
        }
    }

    private func content(_ p: Person) -> some View {
        List {
            Section {
                VStack(spacing: 10) {
                    Avatar(name: p.name, initials: p.initials, size: 76)
                    Text(p.name).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
                    if let role = p.role { Text(role).foregroundStyle(.secondary) }
                    HStack(spacing: 6) {
                        if let c = p.circle {
                            Label(c.name, systemImage: "circle.fill")
                                .labelStyle(TightLabel(color: Theme.circle(c.color)))
                        }
                        if let due = p.health == "due" || p.health == "soon" ? Say.due(p.dueInDays) : nil {
                            Text(due).foregroundStyle(Theme.health(p.health))
                        }
                    }
                    .font(.subheadline)
                    HStack(spacing: 10) {
                        ActionButton(title: "Call", icon: "phone.fill", enabled: p.phone != nil) {
                            if let url = Self.link("tel", p.phone) { openURL(url) }
                            model.log(p, .call)
                        }
                        ActionButton(title: "Text", icon: "message.fill", enabled: p.phone != nil) {
                            if let url = Self.link("sms", p.phone) { openURL(url) }
                            model.log(p, .text)
                        }
                        ActionButton(title: "Email", icon: "envelope.fill", enabled: p.email != nil) {
                            if let e = p.email, let url = URL(string: "mailto:\(e)") { openURL(url) }
                            model.log(p, .email)
                        }
                        ActionButton(title: "Log", icon: "checkmark", enabled: true, prominent: true) {
                            logging = p
                        }
                    }
                    .padding(.top, 4)
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }

            if let s = p.summary, !s.isEmpty {
                Section { Text(s) }
            }

            Section("Last time") {
                Text(Answerer(model.snapshot).lastTalked(p).text)
            }

            if !p.talkingPoints.isEmpty {
                Section("Bring up") {
                    ForEach(p.talkingPoints) { t in
                        Label(t.body, systemImage: "text.bubble").labelStyle(.titleAndIcon)
                    }
                }
            }

            if !p.relations.isEmpty {
                Section("Family and people") {
                    ForEach(Array(p.relations.enumerated()), id: \.offset) { _, r in
                        let row = HStack {
                            Text(r.name)
                            Spacer()
                            Text(r.label ?? r.kind.capitalized).foregroundStyle(.secondary)
                        }
                        if let other = r.personId {
                            NavigationLink(value: other) { row }
                        } else {
                            row
                        }
                    }
                }
            }

            if !p.dates.isEmpty {
                Section("Dates") {
                    ForEach(Array(p.dates.enumerated()), id: \.offset) { _, d in
                        HStack {
                            Image(systemName: d.kind == "birthday" ? "gift" : "calendar").foregroundStyle(Theme.accent)
                            Text(d.label ?? d.kind.capitalized)
                            Spacer()
                            Text("\(Say.monthDay(d.month, d.day)) · \(Say.inDays(d.daysAway))")
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }

            if let note = p.pinnedNote {
                Section("Pinned note") { Text(note) }
            }

            if p.howWeMet != nil || p.city != nil || p.phone != nil || p.email != nil {
                Section("Details") {
                    if let h = p.howWeMet { LabeledContent("How we met", value: h) }
                    if let c = p.city { LabeledContent("City", value: c) }
                    if let ph = p.phone { LabeledContent("Phone", value: ph).textSelection(.enabled) }
                    if let e = p.email { LabeledContent("Email", value: e).textSelection(.enabled) }
                }
            }

            if !timeline.isEmpty {
                Section("Recent") {
                    ForEach(timeline) { t in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.title).font(.subheadline.weight(.medium))
                            if let b = t.body, !b.isEmpty { Text(b).font(.subheadline).foregroundStyle(.secondary) }
                        }
                    }
                }
            }
        }
        .navigationTitle(p.callName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button { noting = true } label: { Label("Add a note", systemImage: "note.text.badge.plus") }
                    Menu {
                        Button("Tomorrow") { model.snooze(p, days: 1) }
                        Button("A week") { model.snooze(p, days: 7) }
                        Button("Two weeks") { model.snooze(p, days: 14) }
                        Button("A month") { model.snooze(p, days: 30) }
                    } label: { Label("Snooze", systemImage: "moon.zzz") }
                    if let url = model.store.credentials?.server.appendingPathComponent("people/\(p.id)") {
                        Link(destination: url) { Label("Open in the web app", systemImage: "safari") }
                    }
                } label: { Label("More", systemImage: "ellipsis.circle") }
            }
        }
        .sheet(item: $logging) { LogSheet(person: $0) }
        .sheet(isPresented: $noting) { NoteSheet(person: p) }
        .task(id: p.id) { timeline = await TimelineItem.load(p.id, store: model.store) }
    }

    static func link(_ scheme: String, _ phone: String?) -> URL? {
        guard let phone else { return nil }
        let digits = phone.filter { $0.isNumber || $0 == "+" }
        return URL(string: "\(scheme):\(digits)")
    }
}

/// The page's last few touches and notes, fetched when online (not kept offline).
struct TimelineItem: Identifiable, Decodable {
    var id: String
    var type: String
    var at: String
    var kind: String?
    var body: String?

    var title: String {
        let when = ISODate.parse(at).map { Say.ago($0) } ?? ""
        if type == "note" { return "Note · \(when)" }
        let k = kind.flatMap(TouchKind.init(rawValue:))?.label ?? "Touch"
        return "\(k) · \(when)"
    }

    struct Detail: Decodable { var timeline: [TimelineItem] }

    static func load(_ id: String, store: Store) async -> [TimelineItem] {
        guard let creds = store.credentials else { return [] }
        var req = URLRequest(url: creds.server.appendingPathComponent("api/mobile/people/\(id)"), timeoutInterval: 10)
        req.setValue("Bearer \(creds.token)", forHTTPHeaderField: "Authorization")
        guard let reply = try? await URLSession.shared.data(for: req),
              (reply.1 as? HTTPURLResponse)?.statusCode == 200,
              let d = try? JSONDecoder().decode(Detail.self, from: reply.0) else { return [] }
        return Array(d.timeline.prefix(10))
    }
}

struct ActionButton: View {
    let title: String
    let icon: String
    let enabled: Bool
    var prominent = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: icon).font(.system(size: 18, weight: .semibold))
                Text(title).font(.caption.weight(.medium))
            }
            .frame(maxWidth: .infinity, minHeight: 56)
            .foregroundStyle(prominent ? Color.white : Theme.accent)
            .background(
                prominent ? AnyShapeStyle(Theme.gradient) : AnyShapeStyle(Theme.accent.opacity(0.12)),
                in: RoundedRectangle(cornerRadius: 14, style: .continuous)
            )
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
    }
}

struct TightLabel: LabelStyle {
    let color: Color
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.icon.font(.system(size: 8)).foregroundStyle(color)
            configuration.title
        }
    }
}

/// Log a touch: how, a note, and which talking points came up.
struct LogSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let person: Person
    @State private var kind: TouchKind = .call
    @State private var note = ""
    @State private var points: Set<String> = []

    var body: some View {
        NavigationStack {
            Form {
                Section("How") {
                    Picker("How", selection: $kind) {
                        ForEach(TouchKind.allCases, id: \.self) { k in
                            Label(k.label, systemImage: k.symbol).tag(k)
                        }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                Section("Note") {
                    TextField("What did you talk about?", text: $note, axis: .vertical)
                        .lineLimit(3...8)
                }
                if !person.talkingPoints.isEmpty {
                    Section("Did these come up?") {
                        ForEach(person.talkingPoints) { t in
                            Toggle(t.body, isOn: Binding(
                                get: { points.contains(t.id) },
                                set: { on in if on { points.insert(t.id) } else { points.remove(t.id) } }
                            ))
                        }
                    }
                }
            }
            .navigationTitle(person.callName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        model.log(person, kind, note: note, points: Array(points))
                        dismiss()
                    }
                    .bold()
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

struct NoteSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let person: Person
    @State private var text = ""

    var body: some View {
        NavigationStack {
            Form {
                TextField("Something to remember about \(person.callName)", text: $text, axis: .vertical)
                    .lineLimit(4...12)
            }
            .navigationTitle("Note")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        model.perform(.addNote(personId: person.id, name: person.callName, body: text))
                        dismiss()
                    }
                    .bold()
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .presentationDetents([.medium])
    }
}

/// Add someone by hand (the share sheet does the same from other apps).
struct AddPersonSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var fields: [String: String] = [:]

    private func binding(_ key: String) -> Binding<String> {
        Binding(get: { fields[key] ?? "" }, set: { fields[key] = $0 })
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: binding("name")).textContentType(.name)
                    TextField("Company", text: binding("company")).textContentType(.organizationName)
                    TextField("Title", text: binding("title")).textContentType(.jobTitle)
                }
                Section {
                    TextField("Phone", text: binding("phone")).textContentType(.telephoneNumber).keyboardType(.phonePad)
                    TextField("Email", text: binding("email")).textContentType(.emailAddress)
                        .keyboardType(.emailAddress).textInputAutocapitalization(.never)
                    TextField("Link (LinkedIn, website)", text: binding("link")).keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                }
                Section("Note") {
                    TextField("How you met, what you talked about", text: binding("note"), axis: .vertical)
                        .lineLimit(2...6)
                }
            }
            .navigationTitle("Add someone")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        model.perform(.addPerson(fields))
                        dismiss()
                    }
                    .bold()
                    .disabled((fields["name"] ?? "").trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }
}
