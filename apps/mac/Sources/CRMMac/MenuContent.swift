import AppKit
import SwiftUI

/// The menu bar panel: status at a glance and the things you do most.
struct MenuContent: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var server: ServerController
    @EnvironmentObject var updater: Updater
    var showWindow: (Screen) -> Void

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
                menuButton("Show \(Brand.name) window", "macwindow") { showWindow(.home) }
                menuButton("Phone & devices", "iphone") { showWindow(.devices) }
                menuButton("Backups", "externaldrive.badge.timemachine") { showWindow(.backups) }
                menuButton("Status", "waveform.path.ecg") { showWindow(.status) }
                menuButton("Quit \(Brand.name)", "power") { NSApp.terminate(nil) }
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

    private func menuButton(_ title: String, _ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(MenuRowStyle())
    }
}

private struct MenuRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(RoundedRectangle(cornerRadius: 6).fill(Color.primary.opacity(configuration.isPressed ? 0.12 : 0)))
    }
}

/// The menu bar icon: two people, filled while the CRM is serving.
struct MenuBarIcon: View {
    @ObservedObject var server: ServerController
    @ObservedObject var updater: Updater

    var body: some View {
        Image(systemName: symbol)
    }

    private var symbol: String {
        if case .blocked = server.phase { return "person.2.slash" }
        if updater.available != nil { return "person.2.badge.gearshape.fill" }
        return server.phase.isRunning ? "person.2.fill" : "person.2"
    }
}
