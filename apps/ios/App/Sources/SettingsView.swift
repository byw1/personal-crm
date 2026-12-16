import CRMKit
import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var confirmSignOut = false

    var body: some View {
        List {
            Section("Your CRM") {
                if let server = model.store.credentials?.server {
                    LabeledContent("Server", value: server.host ?? server.absoluteString)
                    Link(destination: server) { Label("Open in Safari", systemImage: "safari") }
                }
                LabeledContent("People on this phone", value: "\(model.snapshot.people.count)")
                if let last = model.status.lastSync {
                    LabeledContent("Last synced", value: Say.ago(last) == "today"
                                   ? last.formatted(date: .omitted, time: .shortened) : Say.ago(last))
                }
                if let error = model.status.lastError {
                    Text(error).font(.footnote).foregroundStyle(.secondary)
                }
                Button {
                    Task { await model.sync() }
                } label: {
                    HStack {
                        Label("Sync now", systemImage: "arrow.triangle.2.circlepath")
                        if model.syncing { Spacer(); ProgressView() }
                    }
                }
            }

            if !model.pending.isEmpty {
                Section {
                    ForEach(model.pending) { a in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(a.summary)
                            Text(a.createdAt.formatted(date: .abbreviated, time: .shortened))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                } header: {
                    Text("Waiting to send")
                } footer: {
                    Text("These are saved on the phone and go to your CRM as soon as it’s reachable.")
                }
            }

            Section {
                Tip(icon: "mic.fill", title: "Siri",
                    text: "“When did I last talk to Sarah in Personal CRM?”, “Ask Personal CRM”, “Who’s due in Personal CRM?”")
                Tip(icon: "square.grid.2x2.fill", title: "Widgets",
                    text: "Touch and hold the Home Screen, tap Edit, then Add Widget and pick Personal CRM. Tick people off right from the widget.")
                Tip(icon: "lock.fill", title: "Lock Screen",
                    text: "Touch and hold the Lock Screen, tap Customize, and add the “Due today” widget.")
                Tip(icon: "square.and.arrow.up", title: "Share sheet",
                    text: "Share a contact, a LinkedIn profile or an email signature to Personal CRM to add the person.")
            } header: {
                Text("Get more out of it")
            }

            Section {
                Button("Sign out of this phone", role: .destructive) { confirmSignOut = true }
            } footer: {
                Text("Removes the copy on this phone. Your CRM keeps everything.")
            }
        }
        .navigationTitle("Settings")
        .confirmationDialog("Sign out of this phone?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { model.signOut() }
        } message: {
            Text(model.pending.isEmpty ? "You can pair again any time."
                 : "\(Say.plural(model.pending.count, "change")) not sent yet will be lost.")
        }
    }
}

private struct Tip: View {
    let icon: String
    let title: String
    let text: String
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon).foregroundStyle(Theme.accent).frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(text).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}
