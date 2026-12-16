import CRMKit
import SwiftUI

/// Who's due, today's reminders, who's coming up and birthdays: the daily loop.
struct TodayView: View {
    @Environment(AppModel.self) private var model
    @State private var logging: Person?
    @State private var adding = false

    var body: some View {
        let s = model.snapshot
        let due = s.duePeople
        let reminders = s.reminders.filter { $0.lateBy >= 0 }
        let soon = s.soonPeople
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(greeting).font(.subheadline).foregroundStyle(.secondary)
                    Text(headline(due.count, reminders.count))
                        .font(.title2.weight(.semibold))
                }
                .padding(.vertical, 4)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
            }

            if !due.isEmpty {
                Section("Check in") {
                    ForEach(due) { p in
                        NavigationLink(value: p.id) { PersonRow(person: p) }
                            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                Button { model.log(p, .text) } label: { Label("Texted", systemImage: "message.fill") }
                                    .tint(Theme.good)
                                Button { model.log(p, .call) } label: { Label("Called", systemImage: "phone.fill") }
                                    .tint(.blue)
                            }
                            .swipeActions(edge: .trailing) {
                                Button { model.snooze(p, days: 7) } label: { Label("Snooze", systemImage: "moon.zzz.fill") }
                                    .tint(.indigo)
                                Button { logging = p } label: { Label("Log", systemImage: "square.and.pencil") }
                                    .tint(Theme.accent)
                            }
                            .contextMenu { QuickActions(person: p, logging: $logging) }
                    }
                }
            }

            if !reminders.isEmpty {
                Section("Reminders") {
                    ForEach(reminders) { r in
                        HStack(spacing: 12) {
                            Button { model.done(r) } label: {
                                Image(systemName: "circle").font(.title3).foregroundStyle(Theme.accent)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Mark “\(r.title)” done")
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.title)
                                if let name = r.personName {
                                    Text(r.lateBy > 0 ? "\(name) · \(Say.plural(r.lateBy, "day")) late" : name)
                                        .font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            }

            if !s.dates.isEmpty {
                Section("Birthdays and dates") {
                    ForEach(Array(s.dates.prefix(5).enumerated()), id: \.offset) { _, d in
                        NavigationLink(value: d.personId) {
                            HStack {
                                Image(systemName: d.kind == "birthday" ? "gift.fill" : "calendar")
                                    .foregroundStyle(Theme.accent).frame(width: 28)
                                VStack(alignment: .leading) {
                                    Text(d.name)
                                    Text("\(d.label ?? d.kind.capitalized) \(Say.inDays(d.daysAway))")
                                        .font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            }

            if !soon.isEmpty {
                Section("Coming up") {
                    ForEach(soon.prefix(8)) { p in
                        NavigationLink(value: p.id) { PersonRow(person: p) }
                    }
                }
            }

            if due.isEmpty && reminders.isEmpty {
                Section {
                    VStack(spacing: 8) {
                        Image(systemName: "checkmark.seal.fill").font(.largeTitle).foregroundStyle(Theme.good)
                        Text("All caught up").font(.headline)
                        Text(model.snapshot.people.isEmpty
                             ? "Your people will show up here after the first sync."
                             : "Nobody is due today. Nice work.")
                            .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
                }
            }
        }
        .navigationTitle("Today")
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

    private var greeting: String {
        let h = Calendar.current.component(.hour, from: Date())
        return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
    }

    private func headline(_ due: Int, _ reminders: Int) -> String {
        switch (due, reminders) {
        case (0, 0): return "You’re all caught up"
        case (_, 0): return "\(Say.plural(due, "person", "people")) to check in with"
        case (0, _): return Say.plural(reminders, "reminder") + " today"
        default: return "\(Say.plural(due, "person", "people")) and \(Say.plural(reminders, "reminder"))"
        }
    }
}

/// Long-press menu on a person.
struct QuickActions: View {
    @Environment(AppModel.self) private var model
    let person: Person
    @Binding var logging: Person?

    var body: some View {
        Button { model.log(person, .call) } label: { Label("Called", systemImage: "phone.fill") }
        Button { model.log(person, .text) } label: { Label("Texted", systemImage: "message.fill") }
        Button { model.log(person, .meet) } label: { Label("Met up", systemImage: "cup.and.saucer.fill") }
        Button { logging = person } label: { Label("Log with a note…", systemImage: "square.and.pencil") }
        Menu {
            Button("Tomorrow") { model.snooze(person, days: 1) }
            Button("A week") { model.snooze(person, days: 7) }
            Button("Two weeks") { model.snooze(person, days: 14) }
            Button("A month") { model.snooze(person, days: 30) }
        } label: { Label("Snooze", systemImage: "moon.zzz") }
    }
}
