import AppKit
import SwiftUI

/// The menu bar panel: status at a glance and the things you do most.
struct MenuContent: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var server: ServerController
    @EnvironmentObject var updater: Updater
    var showWindow: (Screen) -> Void
    var quit: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                BrandMark(size: 34)
                VStack(alignment: .leading, spacing: 1) {
                    Text(Brand.name).font(.headline)
                    Text(server.phase.isRunning ? "Running on \(MacSystem.computerName)" : server.phase.label)
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                StatusDot(tone: server.phase.isRunning ? .good : .warn, pulsing: !server.phase.isRunning)
            }

            Button { model.openCRM() } label: {
                Label("Open \(Brand.name)", systemImage: "arrow.up.right.square").frame(maxWidth: .infinity)
            }
            .buttonStyle(.primaryWide)
            .keyboardShortcut("o")
            .disabled(!server.phase.isRunning)

            if let r = updater.available {
                Button { showWindow(.updates) } label: {
                    HStack {
                        Image(systemName: "sparkles").foregroundStyle(Theme.accent)
                        Text("Version \(r.version) is available")
                        Spacer()
                        Image(systemName: "chevron.right").foregroundStyle(.secondary)
                    }
                }
                .buttonStyle(.plain)
                .padding(10)
                .background(RoundedRectangle(cornerRadius: 8).fill(Theme.accent.opacity(0.1)))
            }

            if let url = model.phoneURL {
                HStack(spacing: 12) {
                    QRCodeView(text: url, size: 84)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("On your phone").font(.subheadline.weight(.semibold))
                        Text(url).font(.caption.monospaced()).foregroundStyle(.secondary).lineLimit(2)
                        CopyButton(text: url)
                    }
                }
            }

            Divider()

            row(icon: "externaldrive", title: "Last backup", value: model.status?.backups.lastOk.map { Format.ago($0.at) } ?? "Not yet",
                tone: Tone(health: model.status?.backups.health))
            HStack {
                Button("Back up now") { Task { await model.backUpNow() } }.disabled(!server.phase.isRunning || model.busy != nil)
                if let busy = model.busy { ProgressView().controlSize(.small); Text(busy).font(.caption).foregroundStyle(.secondary) }
            }
            .controlSize(.small)

            Divider()

            VStack(alignment: .leading, spacing: 2) {
                menuButton("Quick capture (\(QuickCapture.shared.shortcut == .off ? "no shortcut" : QuickCapture.shared.shortcut.label))", "bolt", key: "k") {
                    QuickCapture.shared.show()
                }
                menuButton("Show \(Brand.name) window", "macwindow", key: "1") { showWindow(.home) }
                menuButton("Phone & devices", "iphone", key: "2") { showWindow(.devices) }
                menuButton("Backups", "externaldrive.badge.timemachine", key: "3") { showWindow(.backups) }
                menuButton("Status", "waveform.path.ecg", key: "5") { showWindow(.status) }
                menuButton("Contacts & Calendar", "person.2.circle", key: "6") { showWindow(.sync) }
                menuButton("Messages & Calls", "message", key: "7") { showWindow(.comms) }
                menuButton("Quit \(Brand.name)…", "power", key: "q", action: quit)
            }
        }
        .padding(14)
        .frame(width: 320)
        .tint(Theme.accent)
    }

    private func row(icon: String, title: String, value: String, tone: Tone) -> some View {
        HStack {
            Label(title, systemImage: icon).foregroundStyle(.secondary)
            Spacer()
            StatusDot(tone: tone)
            Text(value)
        }
        .font(.callout)
    }

    private func menuButton(_ title: String, _ icon: String, key: Character, action: @escaping () -> Void) -> some View {
        MenuRow(title: title, icon: icon, key: key, action: action)
    }
}

/// A row in the panel that highlights under the pointer like a real menu item
/// and shows its shortcut.
private struct MenuRow: View {
    let title: String
    let icon: String
    let key: Character
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack {
                Label(title, systemImage: icon)
                Spacer()
                Text("⌘\(String(key).uppercased())").font(.caption).foregroundStyle(hovering ? Color.white.opacity(0.8) : Color.secondary)
            }
            .foregroundStyle(hovering ? Color.white : Color.primary)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 6).fill(hovering ? Theme.accent : Color.clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .keyboardShortcut(KeyEquivalent(key))
        .onHover { hovering = $0 }
    }
}

/// The menu bar icon: the brand mark, dimmed while the CRM is not serving.
struct MenuBarIcon: View {
    @ObservedObject var server: ServerController
    @ObservedObject var updater: Updater

    var body: some View {
        if case .blocked = server.phase {
            Image(systemName: "exclamationmark.triangle")
        } else if updater.available != nil {
            Image(systemName: "arrow.down.circle")
        } else {
            // The brand mark, as a template so it follows light and dark menu bars.
            Image(nsImage: Mark.image(size: 18, template: true, dimmed: !server.phase.isRunning))
        }
    }
}
