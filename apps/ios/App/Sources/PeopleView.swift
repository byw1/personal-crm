import CRMKit
import SwiftUI

/// Everyone, searchable, with quick filters. Search runs on the phone's copy,
/// so it's instant and works offline.
struct PeopleView: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var filter: Filter = .all
    @State private var logging: Person?
    @State private var adding = false

    enum Filter: String, CaseIterable, Identifiable {
        case all = "All", due = "Due", starred = "Starred"
        var id: String { rawValue }
    }

    private var people: [Person] {
        let s = model.snapshot
        let base = query.trimmingCharacters(in: .whitespaces).isEmpty
            ? s.people
            : PeopleFinder(s.people).search(query, limit: 200)
        switch filter {
        case .all: return base
        case .due: return base.filter { $0.health == "due" || $0.health == "soon" }
        case .starred: return base.filter(\.starred)
        }
    }

    var body: some View {
        let list = people
        List {
            Section {
                Picker("Show", selection: $filter) {
                    ForEach(Filter.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            Section {
                ForEach(list.prefix(500)) { p in
                    NavigationLink(value: p.id) { PersonRow(person: p) }
                        .swipeActions(edge: .leading, allowsFullSwipe: true) {
                            Button { model.log(p, .text) } label: { Label("Texted", systemImage: "message.fill") }
                                .tint(Theme.good)
                            Button { model.log(p, .call) } label: { Label("Called", systemImage: "phone.fill") }
                                .tint(.blue)
                        }
                        .contextMenu { QuickActions(person: p, logging: $logging) }
                }
            } footer: {
                if list.count > 500 { Text("Showing 500 of \(list.count). Search to narrow it down.") }
            }
        }
        .overlay {
            if list.isEmpty {
                if query.isEmpty {
                    ContentUnavailableView("No one here yet", systemImage: "person.2",
                                           description: Text("People you add in the CRM show up here."))
                } else {
                    ContentUnavailableView.search(text: query)
                }
            }
        }
        .navigationTitle("People")
        .searchable(text: $query, prompt: "Name, nickname")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { SyncBadge() }
            ToolbarItem(placement: .topBarTrailing) {
                Button { adding = true } label: { Label("Add someone", systemImage: "person.badge.plus") }
            }
        }
        .refreshable { await model.sync() }
        .sheet(item: $logging) { LogSheet(person: $0) }
        .sheet(isPresented: $adding) { AddPersonSheet() }
    }
}

/// Type a question, get the answer Siri would give.
struct AskView: View {
    @Environment(AppModel.self) private var model
    @State private var question = ""
    @State private var answers: [(q: String, a: Answer)] = []
    @FocusState private var focused: Bool

    private let examples = [
        "Who’s due today?",
        "When did I last talk to {first}?",
        "What’s {first}’s kid’s name?",
        "Any birthdays coming up?",
        "Tell me about {first}",
    ]

    private var sampleName: String {
        let s = model.snapshot
        return (s.people.first { !$0.relations.isEmpty } ?? s.duePeople.first ?? s.people.first)?.callName ?? "Sarah"
    }

    var body: some View {
        List {
            Section {
                HStack {
                    TextField("Ask about your people", text: $question)
                        .focused($focused)
                        .submitLabel(.search)
                        .onSubmit(ask)
                    Button(action: ask) { Image(systemName: "arrow.up.circle.fill").font(.title2) }
                        .disabled(question.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityLabel("Ask")
                }
            } footer: {
                Text("Or ask Siri: “Ask Personal CRM”, “When did I last talk to \(sampleName) in Personal CRM?”")
            }

            ForEach(Array(answers.enumerated().reversed()), id: \.offset) { _, item in
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(item.q).font(.subheadline).foregroundStyle(.secondary)
                        Text(item.a.text)
                    }
                    if let id = item.a.personId, let p = model.snapshot.person(id) {
                        Button {
                            model.tab = .today
                            model.todayPath = [p.id]
                        } label: { Label("Open \(p.callName)", systemImage: "person.crop.circle") }
                    }
                }
            }

            if answers.isEmpty {
                Section("Try") {
                    ForEach(examples, id: \.self) { e in
                        let text = e.replacingOccurrences(of: "{first}", with: sampleName)
                        Button(text) {
                            question = text
                            ask()
                        }
                    }
                }
            }
        }
        .navigationTitle("Ask")
    }

    private func ask() {
        let q = question.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return }
        answers.append((q, Answerer(model.snapshot).answer(q)))
        question = ""
    }
}
