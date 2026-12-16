import AppKit
import Combine
import SwiftUI

/// Messages & Calls: one permission step (Full Disk Access), then switches
/// for texts, calls and "Text your CRM".
struct CommsScreen: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var comms: CommsController
    /// While the screen is open, notice Full Disk Access being turned on.
    private let recheck = Timer.publish(every: 2, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            PageHeader(
                title: "Messages & Calls",
                subtitle: "Log your texts and calls as touches by themselves, see who’s waiting on a reply, and text notes to your CRM. Everything stays on this Mac."
            )

            if let s = comms.status, s.waiting > 0 {
                Card(title: "Waiting on you", systemImage: "arrowshape.turn.up.left") {
                    HStack {
                        Text("\(s.waiting) \(s.waiting == 1 ? "person is" : "people are") waiting on a reply")
                            .font(.title3.weight(.semibold))
                        Spacer()
                        Button { model.openCRM("waiting") } label: {
                            Label("Open in \(Brand.name)", systemImage: "arrow.up.right.square")
                        }
                        .buttonStyle(.primary)
                    }
                }
            }

            accessCard

            Card(title: "Texts", systemImage: "message") {
                Toggle(isOn: Binding(get: { comms.messagesOn }, set: { on in Task { await comms.setMessages(on) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Log texts as touches").font(.headline)
                        Text("Each day you text someone in \(Brand.name) (matched by phone or email) becomes one “Texted” touch. Days only they wrote show up in Waiting on you instead. Starts with the last 30 days; the last year is counted for circle suggestions.")
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .toggleStyle(.switch)
                .disabled(comms.messagesAccess != .granted && !comms.messagesOn)
                Toggle(isOn: Binding(get: { comms.groupChatsOn }, set: { comms.groupChatsOn = $0 })) {
                    Text("Count group chats (up to \(CommsController.groupLimit) people)")
                }
                .disabled(!comms.messagesOn)
                accessRow(comms.messagesAccess, what: "Messages")
                if let r = comms.messagesResult { resultRow(r) }
            }

            Card(title: "Calls & FaceTime", systemImage: "phone") {
                Toggle(isOn: Binding(get: { comms.callsOn }, set: { on in Task { await comms.setCalls(on) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Log calls as touches").font(.headline)
                        Text("Calls and FaceTime that connected are logged with their length. A missed call shows up in Waiting on you. iPhone calls appear here when the Mac uses the same Apple Account and “Calls on Other Devices” is on in the iPhone’s Phone settings.")
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .toggleStyle(.switch)
                .disabled(comms.callsAccess != .granted && !comms.callsOn)
                accessRow(comms.callsAccess, what: "the call history")
                if let r = comms.callsResult { resultRow(r) }
            }

            Card(title: "Text your CRM", systemImage: "square.and.pencil") {
                Toggle(isOn: Binding(get: { comms.captureOn }, set: { comms.captureOn = $0 })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Save notes I text myself").font(.headline)
                        Text("In Messages on your iPhone, start a conversation with your own number or email and send something like “Met Jess at Blue Bottle, she’s moving to Austin”. It shows up on the Suggestions page, where you check who it’s about and save it. Only notes sent after you turn this on.")
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .toggleStyle(.switch)
                .disabled(!comms.messagesOn)
                if !comms.messagesOn {
                    Text("Turn on “Log texts as touches” first.").font(.callout).foregroundStyle(.secondary)
                }
            }

            HStack {
                Button { Task { await comms.syncNow() } } label: {
                    Label(comms.running ? "Reading…" : "Read now", systemImage: "arrow.triangle.2.circlepath")
                }
                .disabled(comms.running || !(comms.messagesOn || comms.callsOn))
                Button { model.openCRM("circles/suggest") } label: {
                    Label("Sort circles for me", systemImage: "circle.grid.cross")
                }
                Spacer()
                Text("Reads only. Never sends anything.").font(.callout).foregroundStyle(.secondary)
            }
        }
        .onAppear {
            comms.refreshAccess()
            Task { await comms.refreshStatus() }
        }
        .onReceive(recheck) { _ in comms.refreshAccess() }
    }

    @ViewBuilder
    private var accessCard: some View {
        let granted = !comms.needsFullDiskAccess
        Card(title: "Step 1: Full Disk Access", systemImage: granted ? "checkmark.shield" : "lock.shield") {
            if granted {
                HStack {
                    StatusDot(tone: .good)
                    Text("\(Brand.name) can read Messages and your call history.")
                }
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    Text("macOS keeps Messages and call history behind Full Disk Access. It’s a one-time switch:")
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("1. Click Open Settings below.")
                        Text("2. Turn on \(Brand.name) in the list. Not there? Click +, pick \(Brand.name) in Applications, and turn it on.")
                        Text("3. Come back here. This page notices by itself.")
                    }
                    .font(.callout)
                    .fixedSize(horizontal: false, vertical: true)
                    HStack {
                        Button { CommsController.openFullDiskAccessSettings() } label: {
                            Label("Open Settings", systemImage: "gear")
                        }
                        .buttonStyle(.primary)
                        Button("Show \(Brand.name) in Finder") {
                            NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL])
                        }
                    }
                    Text("Still says no after turning it on? Quit \(Brand.name) from the menu bar and open it again.")
                        .font(.callout).foregroundStyle(.secondary)
                }
            }
        }
    }

    @ViewBuilder
    private func accessRow(_ access: CommsReader.Access, what: String) -> some View {
        switch access {
        case .granted: EmptyView()
        case .needsFullDiskAccess:
            HStack {
                StatusDot(tone: .bad)
                Text("Needs Full Disk Access (step 1) to read \(what).")
            }
            .font(.callout)
        case .missing:
            HStack {
                StatusDot(tone: .idle)
                Text("There’s nothing to read yet: open \(what == "Messages" ? "Messages" : "FaceTime") on this Mac and sign in.")
            }
            .font(.callout)
        }
    }

    private func resultRow(_ r: SyncController.Outcome) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            StatusDot(tone: r.ok ? .good : .bad)
            Text("\(Format.ago(r.at)): \(r.text)")
                .font(.callout)
                .foregroundStyle(r.ok ? Color.secondary : Theme.bad)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
