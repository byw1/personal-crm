import AppKit
import SwiftUI

/// First launch: a few friendly steps while the server starts in the
/// background, ending with the CRM open in the browser to create an account.
struct WelcomeView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var server: ServerController
    var finish: () -> Void

    enum Step: Int, CaseIterable { case hello, backups, alwaysOn, phone, ready }
    @State private var step: Step = .hello
    @State private var backupChoice: URL?
    @State private var openAtLogin = true
    @State private var keepAwake = true
    @State private var powerNote: String?

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                Theme.gradient
                VStack(spacing: 10) {
                    BrandMark(size: 72)
                        .shadow(color: .black.opacity(0.25), radius: 12, y: 6)
                    Text(Brand.name).font(.system(size: 28, weight: .bold)).foregroundStyle(.white)
                    Text(Brand.tagline).foregroundStyle(.white.opacity(0.85))
                }
                .padding(.vertical, 26)
            }
            .frame(height: 210)

            VStack(alignment: .leading, spacing: 16) {
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .opacity))
                    .id(step)
                footer
            }
            .padding(28)
        }
        .frame(width: 600, height: 600)
        .tint(Theme.accent)
    }

    @ViewBuilder private var content: some View {
        switch step {
        case .hello:
            VStack(alignment: .leading, spacing: 14) {
                Text("Welcome").font(.title.weight(.bold))
                Text("\(Brand.name) runs right here on \(MacSystem.computerName). Your people, notes and reminders stay on this Mac, and you reach them from your phone and laptop.")
                    .fixedSize(horizontal: false, vertical: true)
                feature("lock.fill", "Private", "One file on this Mac. No cloud account.")
                feature("externaldrive.fill", "Backed up", "A copy every night, restorable in one click.")
                feature("iphone", "On your phone", "Scan a code. Works anywhere with Tailscale.")
            }
        case .backups:
            VStack(alignment: .leading, spacing: 14) {
                Text("Where should backups go?").font(.title.weight(.bold))
                Text("Every night \(Brand.name) saves a copy of everything. Somewhere other than this Mac’s disk is safest.")
                    .foregroundStyle(.secondary)
                if let icloud = MacSystem.iCloudDrive {
                    choice("icloud", "iCloud Drive", "Off this Mac, on all your devices.", icloud.appendingPathComponent("\(Brand.name) Backups"))
                }
                ForEach(MacSystem.externalVolumes, id: \.self) { v in
                    choice("externaldrive", v.lastPathComponent, "An external drive.", v.appendingPathComponent("\(Brand.name) Backups"))
                }
                choice("internaldrive", "This Mac", "Simple, but lost if this disk fails.", nil)
                Button("Choose another folder…") {
                    let panel = NSOpenPanel()
                    panel.canChooseDirectories = true
                    panel.canChooseFiles = false
                    panel.canCreateDirectories = true
                    panel.prompt = "Back Up Here"
                    if panel.runModal() == .OK { backupChoice = panel.url }
                }
                .buttonStyle(.link)
            }
        case .alwaysOn:
            VStack(alignment: .leading, spacing: 14) {
                Text("Keep it running").font(.title.weight(.bold))
                Text("So your phone can always reach it.").foregroundStyle(.secondary)
                Toggle(isOn: $openAtLogin) { labeled("Open \(Brand.name) when you log in", "It lives in the menu bar.") }
                Toggle(isOn: $keepAwake) { labeled("Keep this Mac awake", "The display can still turn off.") }
                HStack {
                    labeled("Start again after a power cut", "Asks for your password once.")
                    Spacer()
                    Button("Turn on…") {
                        powerNote = MacSystem.enableRestartAfterPowerFailure()
                            ?? (MacSystem.restartsAfterPowerFailure() ? "On." : nil)
                    }
                }
                if let powerNote { Text(powerNote).font(.caption).foregroundStyle(.secondary) }
            }
        case .phone:
            DevicesStep()
        case .ready:
            VStack(alignment: .leading, spacing: 14) {
                Text(server.phase.isRunning ? "All set" : "Almost there").font(.title.weight(.bold))
                HStack(spacing: 8) {
                    StatusPill(server: server)
                }
                Text(server.phase.isRunning
                     ? "Open \(Brand.name) in your browser and create your account. You’ll find everything else in the menu bar."
                     : "\(Brand.name) is getting ready. The first start takes a moment.")
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var footer: some View {
        HStack {
            HStack(spacing: 6) {
                ForEach(Step.allCases, id: \.self) { s in
                    Capsule().fill(s == step ? Theme.accent : Color.secondary.opacity(0.25))
                        .frame(width: s == step ? 18 : 6, height: 6)
                }
            }
            Spacer()
            if step != .hello {
                Button("Back") { withAnimation { step = Step(rawValue: step.rawValue - 1)! } }
            }
            if step == .ready {
                Button("Open \(Brand.name)") {
                    complete()
                    model.openCRM()
                }
                .buttonStyle(.primary)
                .disabled(!server.phase.isRunning)
                .keyboardShortcut(.defaultAction)
            } else {
                Button(step == .hello ? "Get started" : "Continue") { advance() }
                    .buttonStyle(.primary)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: step)
    }

    private func advance() {
        switch step {
        case .backups:
            if backupChoice != nil || UserDefaults.standard.bool(forKey: "backupChosen") {
                let choice = backupChoice
                Task {
                    // The server may still be starting on a first launch.
                    _ = await server.waitUntilRunning(timeout: 180)
                    await model.setBackupFolder(choice)
                }
            }
        case .alwaysOn:
            try? MacSystem.setOpensAtLogin(openAtLogin)
            model.keepAwake = keepAwake
        default: break
        }
        withAnimation { step = Step(rawValue: step.rawValue + 1)! }
    }

    private func complete() {
        model.setupComplete = true
        finish()
    }

    private func feature(_ icon: String, _ title: String, _ text: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.title3).foregroundStyle(Theme.accent).frame(width: 28)
            VStack(alignment: .leading) {
                Text(title).font(.headline)
                Text(text).foregroundStyle(.secondary)
            }
        }
    }

    private func labeled(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title)
            Text(text).font(.caption).foregroundStyle(.secondary)
        }
    }

    private func choice(_ icon: String, _ title: String, _ text: String, _ url: URL?) -> some View {
        let selected = backupChoice == url
        return Button {
            backupChoice = url
            UserDefaults.standard.set(true, forKey: "backupChosen")
        } label: {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.title3).frame(width: 28).foregroundStyle(Theme.accent)
                VStack(alignment: .leading) {
                    Text(title).font(.headline)
                    Text(text).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? Theme.accent : .secondary)
            }
            .padding(12)
            .contentShape(Rectangle())
            .background(RoundedRectangle(cornerRadius: 10).fill(selected ? Theme.accent.opacity(0.08) : Color.clear))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(selected ? Theme.accent : Color.primary.opacity(0.1)))
        }
        .buttonStyle(.plain)
    }
}

/// The phone step: a QR code as soon as the server has an address.
private struct DevicesStep: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        HStack(alignment: .top, spacing: 20) {
            VStack(alignment: .leading, spacing: 12) {
                Text("Add your phone").font(.title.weight(.bold))
                Text("Point your phone’s camera at the code, open the link, then tap Share → Add to Home Screen.")
                    .fixedSize(horizontal: false, vertical: true)
                if model.access?.tailscale.serving != true {
                    Text(MacSystem.tailscaleInstalled
                         ? "To use it away from home, turn on Tailscale https under Phone & devices later."
                         : "This code works on your home Wi-Fi. Add Tailscale later to use it anywhere.")
                        .font(.callout).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer()
            if let url = model.phoneURL {
                VStack(spacing: 6) {
                    QRCodeView(text: url, size: 150)
                    Text(url).font(.caption.monospaced()).foregroundStyle(.secondary)
                }
            } else {
                ProgressView().frame(width: 170, height: 170)
            }
        }
    }
}
