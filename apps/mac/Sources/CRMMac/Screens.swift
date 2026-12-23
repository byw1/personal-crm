import AppKit
import SwiftUI

/// The main window: a sidebar and one screen per job.
enum Screen: String, CaseIterable, Identifiable {
    case home, devices, backups, updates, status, sync, comms, capture
    var id: String { rawValue }

    var title: String {
        switch self {
        case .home: return "Home"
        case .devices: return "Phone & devices"
        case .sync: return "Contacts & Calendar"
        case .comms: return "Messages & Calls"
        case .capture: return "Quick capture"
        case .backups: return "Backups"
        case .updates: return "Updates"
        case .status: return "Status"
        }
    }

    var icon: String {
        switch self {
        case .home: return "house"
        case .devices: return "iphone"
        case .sync: return "person.2.circle"
        case .comms: return "message"
        case .capture: return "bolt"
        case .backups: return "externaldrive.badge.timemachine"
        case .updates: return "arrow.down.circle"
        case .status: return "waveform.path.ecg"
        }
    }
}

struct MainWindow: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var server: ServerController
    @EnvironmentObject var updater: Updater
    @State var screen: Screen? = .home

    var body: some View {
        NavigationSplitView {
            List(selection: $screen) {
                ForEach(Screen.allCases) { s in
                    Label(s.title, systemImage: s.icon)
                        .badge(s == .updates && updater.available != nil ? 1 : 0)
                        .tag(s)
                }
            }
            .navigationSplitViewColumnWidth(min: 190, ideal: 210)
            .safeAreaInset(edge: .top) {
                HStack(spacing: 10) {
                    BrandMark(size: 30)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(Brand.name).font(.headline)
                        Text("v\(Brand.version)").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
            }
        } detail: {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let banner = model.message {
                        BannerView(banner: banner) { model.message = nil }
                    }
                    switch screen ?? .home {
                    case .home: HomeScreen(go: { screen = $0 })
                    case .devices: DevicesScreen()
                    case .sync: SyncScreen(sync: model.sync)
                    case .comms: CommsScreen(comms: model.comms)
                    case .capture: QuickCaptureScreen()
                    case .backups: BackupsScreen()
                    case .updates: UpdatesScreen()
                    case .status: StatusScreen()
                    }
                }
                .padding(28)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    HStack(spacing: 10) {
                        if let busy = model.busy {
                            ProgressView().controlSize(.small)
                            Text(busy).foregroundStyle(.secondary)
                        }
                        StatusPill(server: server)
                        Button { model.openCRM() } label: { Label("Open \(Brand.name)", systemImage: "arrow.up.right.square") }
                            .disabled(!server.phase.isRunning)
                    }
                }
            }
        }
        .frame(minWidth: 820, minHeight: 560)
        .tint(Theme.accent)
    }
}

// MARK: - Home

struct HomeScreen: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var server: ServerController
    @EnvironmentObject var updater: Updater
    var go: (Screen) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .center, spacing: 18) {
                BrandMark(size: 64)
                VStack(alignment: .leading, spacing: 4) {
                    Text(greeting).font(.largeTitle.weight(.bold))
                    Text(Brand.tagline).foregroundStyle(.secondary)
                }
            }
            .padding(.bottom, 4)

            HStack(spacing: 14) {
                Button { model.openCRM() } label: {
                    Label("Open \(Brand.name)", systemImage: "arrow.up.right.square").frame(maxWidth: .infinity)
                }
                .buttonStyle(.primaryWide)
                .disabled(!server.phase.isRunning)
                Button { go(.devices) } label: {
                    Label("Add your phone", systemImage: "qrcode").frame(maxWidth: .infinity).padding(.vertical, 3)
                }
                .controlSize(.large)
            }

            if let pending = model.sync.status?.pending, pending.total > 0 {
                Card(title: "From Contacts & Calendar", systemImage: "tray.full") {
                    HStack {
                        Text(SyncScreen.pendingText(pending))
                        Spacer()
                        Button("Review") { model.openCRM("suggestions") }
                    }
                }
            }

            if case .available(let r) = updater.state {
                Card(title: "Update", systemImage: "sparkles") {
                    HStack {
                        Text("\(Brand.name) \(r.version) is ready to install.")
                        Spacer()
                        Button("See update") { go(.updates) }
                    }
                }
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 14) {
                tile("Server", icon: "server.rack", tone: server.phase.isRunning ? .good : .warn,
                     value: server.phase.isRunning ? "Running" : server.phase.label,
                     detail: server.startedAt.map { "Up since \($0.formatted(date: .omitted, time: .shortened))" } ?? " ") { go(.status) }
                tile("Backups", icon: "externaldrive", tone: Tone(health: model.status?.backups.health),
                     value: model.status?.backups.lastOk.map { "Last \(Format.ago($0.at))" } ?? "Not yet",
                     detail: model.backups.map { $0.config.custom ? URL(fileURLWithPath: $0.config.dir).lastPathComponent : "In the data folder" } ?? " ") { go(.backups) }
                tile("Your phone", icon: "iphone", tone: model.access?.tailscale.serving == true ? .good : .idle,
                     value: model.access?.tailscale.serving == true ? "Anywhere, over https" : "Home Wi-Fi",
                     detail: model.phoneURL ?? " ") { go(.devices) }
                tile("Data", icon: "cylinder.split.1x2", tone: model.status?.database.schema.state == "ok" ? .good : .idle,
                     value: Format.bytes(model.status?.database.sizeBytes),
                     detail: model.status?.disks.data.map { "\(Format.bytes($0.freeBytes)) free on disk" } ?? " ") { go(.status) }
            }
        }
    }

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: Date())
        return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
    }

    private func tile(_ title: String, icon: String, tone: Tone, value: String, detail: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Card(title: title, systemImage: icon) {
                HStack(spacing: 8) {
                    StatusDot(tone: tone)
                    Text(value).font(.title3.weight(.semibold)).lineLimit(1)
                }
                Text(detail).font(.callout).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
            }
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Phone & devices

struct DevicesScreen: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var server: ServerController

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            PageHeader(title: "Phone & devices", subtitle: "Scan with your phone’s camera, then tap Share → Add to Home Screen.")

            if let url = model.phoneURL {
                Card {
                    HStack(alignment: .center, spacing: 22) {
                        QRCodeView(text: url, size: 170)
                        VStack(alignment: .leading, spacing: 10) {
                            Text(model.access?.tailscale.serving == true ? "Works anywhere" : "Works at home")
                                .font(.title2.weight(.semibold))
                            Text(url).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                            Text(model.access?.tailscale.serving == true
                                 ? "A private https address on your tailnet. Nothing is open to the internet."
                                 : "On the same Wi-Fi as this Mac. Turn on Tailscale below to use it anywhere.")
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                            CopyButton(text: url)
                        }
                    }
                }
            }

            tailscaleCard

            Card(title: "All addresses", systemImage: "network") {
                if let urls = model.access?.urls, !urls.isEmpty {
                    VStack(spacing: 10) {
                        ForEach(urls) { u in
                            HStack(alignment: .top) {
                                StatusDot(tone: u.works == false ? .warn : u.works == true ? .good : .idle).padding(.top, 5)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(u.label).font(.caption).foregroundStyle(.secondary)
                                    Text(u.url).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
                                    Text(u.note).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                CopyButton(text: u.url)
                            }
                            if u.id != urls.last?.id { Divider() }
                        }
                    }
                } else {
                    Text(server.phase.isRunning ? "Looking…" : "Start \(Brand.name) to see its addresses.").foregroundStyle(.secondary)
                }
            }
        }
    }

    @ViewBuilder private var tailscaleCard: some View {
        let ts = model.access?.tailscale
        Card(title: "Tailscale", systemImage: "lock.shield") {
            if ts?.serving == true, let url = ts?.url {
                Label("On: \(url)", systemImage: "checkmark.seal.fill").foregroundStyle(Theme.good)
            } else if ts?.running == true {
                Text("Tailscale is connected. Serve \(Brand.name) on your tailnet to get a private https address that works from your phone anywhere.")
                    .fixedSize(horizontal: false, vertical: true)
                Button("Turn on https with Tailscale") { Task { await model.turnOnTailscale() } }.buttonStyle(.primary)
                Text("If this fails, turn on MagicDNS and HTTPS Certificates in the Tailscale admin console’s DNS page.")
                    .font(.caption).foregroundStyle(.secondary)
            } else {
                Text(MacSystem.tailscaleInstalled
                     ? "Tailscale is installed but not connected. Open it and sign in."
                     : "Tailscale gives \(Brand.name) a private https address that works from your phone anywhere, without opening anything to the internet. Install it on this Mac and your phone, and sign in to both with the same account.")
                    .fixedSize(horizontal: false, vertical: true)
                Button(MacSystem.tailscaleInstalled ? "Open Tailscale" : "Get Tailscale") { MacSystem.openTailscale() }
            }
        }
    }
}

// MARK: - Backups

struct BackupsScreen: View {
    @EnvironmentObject var model: AppModel
    @State private var keep = 14
    @State private var hour = 3
    @State private var enabled = true
    @State private var confirming: BackupFile?

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            PageHeader(title: "Backups", subtitle: "A copy of everything, every night. Any copy restores with one click.")

            Card(title: "Last backup", systemImage: "clock.arrow.circlepath") {
                HStack {
                    StatusDot(tone: Tone(health: model.status?.backups.health))
                    Text(model.backups?.lastOk.map { "\(Format.ago($0.at)), \(Format.bytes(Double($0.sizeBytes ?? 0)))" } ?? "No backup yet")
                        .font(.title3.weight(.semibold))
                    Spacer()
                    Button { Task { await model.backUpNow() } } label: { Label("Back up now", systemImage: "arrow.down.doc") }
                        .buttonStyle(.primary)
                        .disabled(model.busy != nil)
                }
                if let s = model.status?.backups, s.health != "good" {
                    Text(s.text).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                if let last = model.backups?.last, !last.ok, let error = last.error {
                    Text(error).foregroundStyle(Theme.bad).fixedSize(horizontal: false, vertical: true)
                    if error.contains("Full Disk Access") {
                        Button("Open Full Disk Access settings") { MacSystem.openFullDiskAccess() }
                    }
                }
            }

            Card(title: "Where", systemImage: "folder") {
                if let b = model.backups {
                    HStack {
                        Image(systemName: b.config.custom ? "externaldrive.fill" : "internaldrive")
                            .foregroundStyle(Theme.accent)
                        VStack(alignment: .leading) {
                            Text(URL(fileURLWithPath: b.config.dir).lastPathComponent).font(.headline)
                            Text(b.config.dir).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                        }
                        Spacer()
                        Button("Show in Finder") { NSWorkspace.shared.open(URL(fileURLWithPath: b.config.dir)) }
                        Button("Change…") { pickFolder() }
                    }
                    if !b.config.custom {
                        Text("Backups are on this Mac’s own disk. An external drive or iCloud Drive keeps a copy safe if this disk fails.")
                            .font(.callout).foregroundStyle(.secondary)
                        HStack {
                            if let icloud = MacSystem.iCloudDrive {
                                Button("Use iCloud Drive") { Task { await model.setBackupFolder(icloud.appendingPathComponent("\(Brand.name) Backups")) } }
                            }
                            ForEach(MacSystem.externalVolumes, id: \.self) { v in
                                Button("Use \(v.lastPathComponent)") { Task { await model.setBackupFolder(v.appendingPathComponent("\(Brand.name) Backups")) } }
                            }
                        }
                    } else {
                        Button("Go back to the data folder") { Task { await model.setBackupFolder(nil) } }.buttonStyle(.link)
                    }
                }
            }

            Card(title: "Schedule", systemImage: "calendar") {
                Toggle("Back up every night", isOn: $enabled)
                HStack(spacing: 18) {
                    Picker("After", selection: $hour) {
                        ForEach(0..<24, id: \.self) { h in Text(String(format: "%02d:00", h)).tag(h) }
                    }
                    .frame(width: 160)
                    Stepper("Keep the newest \(keep)", value: $keep, in: 1...365)
                    Spacer()
                    Button("Save") { Task { await model.saveBackupSchedule(keep: keep, hour: hour, enabled: enabled) } }
                        .disabled(model.backups.map { $0.config.keep == keep && $0.config.hour == hour && $0.config.enabled == enabled } ?? true)
                }
                Text("If the Mac is asleep at that hour, the backup runs as soon as it wakes.").font(.caption).foregroundStyle(.secondary)
            }

            Card(title: "Copies (\(model.backups?.files.count ?? 0))", systemImage: "square.stack.3d.up") {
                if let files = model.backups?.files, !files.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(files) { f in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(Format.date(f.at))
                                    Text("\(kindLabel(f.kind)) · \(Format.bytes(Double(f.sizeBytes)))").font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("Show") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: f.file)]) }.buttonStyle(.link)
                                Button("Restore…") { confirming = f }
                            }
                            .padding(.vertical, 8)
                            if f.id != files.last?.id { Divider() }
                        }
                    }
                } else {
                    Text("None yet. Use Back up now, or wait for tonight’s.").foregroundStyle(.secondary)
                }
            }
        }
        .onAppear(perform: load)
        .onChange(of: model.backups) { _ in load() }
        .confirmationDialog(
            "Restore the backup from \(confirming.map { Format.date($0.at) } ?? "")?",
            isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
            presenting: confirming
        ) { file in
            Button("Restore") { Task { await model.restore(file) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Everything in \(Brand.name) goes back to that moment. What you have now is backed up first, so you can undo this from the same list.")
        }
    }

    private func load() {
        guard let c = model.backups?.config else { return }
        keep = c.keep
        hour = c.hour
        enabled = c.enabled
    }

    private func kindLabel(_ kind: String) -> String {
        switch kind {
        case "nightly": return "Nightly"
        case "manual": return "Manual"
        case "before-restore": return "Before a restore"
        case "upgrade": return "Before an update"
        default: return "Other"
        }
    }

    private func pickFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "Back Up Here"
        panel.message = "Choose where \(Brand.name) keeps its nightly backups. An external drive or iCloud Drive is best."
        if let icloud = MacSystem.iCloudDrive { panel.directoryURL = icloud }
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { await model.setBackupFolder(url) }
    }
}

// MARK: - Updates

struct UpdatesScreen: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var updater: Updater
    @State private var chosen: VersionInfo?

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            PageHeader(title: "Updates", subtitle: "New versions install in one click. If one doesn’t start, the old one comes back on its own.")

            Card(title: "This Mac", systemImage: "desktopcomputer") {
                InfoRow(label: "Version") { Text("\(Brand.version) (\(Brand.build))") }
                if let checked = updater.lastChecked {
                    InfoRow(label: "Checked") { Text(Format.ago(checked)) }
                }
                Toggle("Check for updates automatically", isOn: Binding(get: { updater.autoCheck }, set: { updater.autoCheck = $0 }))
            }

            Card(title: "Latest", systemImage: "arrow.down.circle") {
                switch updater.state {
                case .idle, .upToDate:
                    HStack {
                        if case .upToDate = updater.state {
                            Label("You’re up to date.", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.good)
                        } else {
                            Text("Not checked yet.").foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Check now") { Task { await updater.check() } }
                    }
                case .checking:
                    HStack { ProgressView().controlSize(.small); Text("Checking…") }
                case .available(let r):
                    VStack(alignment: .leading, spacing: 10) {
                        Text("\(Brand.name) \(r.version) is available.").font(.title3.weight(.semibold))
                        HStack {
                            Button("Install and restart") { Task { await updater.install(server: model.server) } }.buttonStyle(.primary)
                            Button("What’s new") { NSWorkspace.shared.open(r.notesURL) }.buttonStyle(.link)
                        }
                        Text("Takes a minute. Your data is copied first and stays where it is.").font(.caption).foregroundStyle(.secondary)
                    }
                case .working(let step):
                    HStack { ProgressView().controlSize(.small); Text(step) }
                case .failed(let message):
                    VStack(alignment: .leading, spacing: 8) {
                        Text(message).foregroundStyle(Theme.bad).fixedSize(horizontal: false, vertical: true)
                        Button("Try again") { Task { await updater.check() } }
                    }
                }
            }

            if !model.versions.isEmpty { allVersions }

            if let last = updater.lastResult, last.state != "running" {
                Card(title: "Last update", systemImage: "clock") {
                    Label(last.step, systemImage: last.state == "done" ? "checkmark.circle.fill" : "arrow.uturn.backward.circle.fill")
                        .foregroundStyle(last.state == "done" ? Theme.good : Theme.warn)
                    if let error = last.error { Text(error).foregroundStyle(.secondary) }
                    if let finished = last.finishedAt { Text(finished.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.secondary) }
                }
            }
        }
        .task { await model.loadVersions() }
        .alert(
            chosen.map { $0.older ? "Go back to \($0.version)?" : "Update to \($0.version)?" } ?? "",
            isPresented: Binding(get: { chosen != nil }, set: { if !$0 { chosen = nil } }),
            presenting: chosen
        ) { v in
            Button(v.older ? "Go back" : "Update") { Task { await model.switchVersion(v) } }
            Button("Cancel", role: .cancel) {}
        } message: { v in
            Text(Self.explain(v))
        }
    }

    private var working: Bool {
        if case .working = updater.state { return true }
        return false
    }

    private var allVersions: some View {
        Card(title: "All versions", systemImage: "clock.arrow.circlepath") {
            ForEach(model.versions) { v in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(v.version).fontWeight(.medium)
                        if let day = Format.parse(v.publishedAt) {
                            Text(day.formatted(date: .abbreviated, time: .omitted)).foregroundStyle(.secondary)
                        }
                        Button("What changed") { NSWorkspace.shared.open(v.url) }.buttonStyle(.link)
                        Spacer()
                        if v.direction == "current" {
                            Text("You’re on this").foregroundStyle(Theme.good)
                        } else if v.blocked == nil {
                            Button(v.older ? "Go back…" : "Update…") { chosen = v }.disabled(working)
                        }
                    }
                    if let blocked = v.blocked {
                        Text(blocked).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    private static func explain(_ v: VersionInfo) -> String {
        let safety = "If \(v.version) doesn’t start, this version comes back on its own."
        guard v.older else { return "Your data is copied first. \(safety)" }
        if v.loses.isEmpty { return "Your people, notes and history stay. Nothing is removed. \(safety)" }
        return "Your people, notes and history stay. This goes away: \(v.loses.joined(separator: " ")) A full backup is taken first. \(safety)"
    }
}

// MARK: - Status

struct StatusScreen: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var server: ServerController
    @State private var keepAwake = true
    @State private var openAtLogin = MacSystem.opensAtLogin
    @State private var powerRestart = false

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            PageHeader(title: "Status", subtitle: "How \(Brand.name) and this Mac are doing.")

            Card(title: "Server", systemImage: "server.rack") {
                InfoRow(label: "State") { StatusPill(server: server) }
                InfoRow(label: "Address") { Text(server.localURL.absoluteString) }
                if let started = server.startedAt { InfoRow(label: "Up since") { Text(started.formatted(date: .abbreviated, time: .shortened)) } }
                InfoRow(label: "Restarts") { Text(server.restarts == 0 ? "None" : "\(server.restarts) since the app opened") }
                if let s = model.status { InfoRow(label: "Node") { Text(s.node) } }
                HStack {
                    Button("Restart") { Task { await model.restartServer() } }
                    Button("Open logs folder") { NSWorkspace.shared.open(Paths.logs) }
                    Button("Download logs") { model.openCRM("api/settings/logs") }
                }
            }

            Card(title: "Data", systemImage: "cylinder.split.1x2") {
                if let s = model.status {
                    InfoRow(label: "Database") { Text("\(Format.bytes(s.database.sizeBytes)) · schema \(s.database.schema.state == "ok" ? "current" : s.database.schema.state)") }
                    if let d = s.disks.data { InfoRow(label: "Free disk") { Text("\(Format.bytes(d.freeBytes)) of \(Format.bytes(d.totalBytes))") } }
                    InfoRow(label: "Backups") { HStack { StatusDot(tone: Tone(health: s.backups.health)); Text(s.backups.text) } }
                }
                InfoRow(label: "Folder") { Text(Paths.data.path) }
                Button("Show data folder") { NSWorkspace.shared.open(Paths.data) }
            }

            Card(title: "Always on", systemImage: "bolt.shield") {
                Toggle("Open \(Brand.name) when I log in", isOn: $openAtLogin)
                    .onChange(of: openAtLogin) { on in try? MacSystem.setOpensAtLogin(on) }
                Toggle("Keep this Mac awake", isOn: $keepAwake)
                    .onChange(of: keepAwake) { on in model.keepAwake = on }
                HStack {
                    Text("Start again after a power cut")
                    Spacer()
                    if powerRestart {
                        Label("On", systemImage: "checkmark").foregroundStyle(Theme.good)
                    } else {
                        Button("Turn on…") {
                            if let error = MacSystem.enableRestartAfterPowerFailure() { model.message = .init(tone: .bad, text: error) }
                            powerRestart = MacSystem.restartsAfterPowerFailure()
                        }
                    }
                }
                Text("For a Mac mini that restarts on its own, also turn on automatic login.").font(.caption).foregroundStyle(.secondary)
                Button("Open Users & Groups") { MacSystem.openUsersAndGroups() }.buttonStyle(.link)
            }

            Card(title: "Recent errors", systemImage: "exclamationmark.triangle") {
                if let errors = model.status?.errors, !errors.isEmpty {
                    ForEach(errors.prefix(8)) { e in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(Format.date(e.at)).font(.caption).foregroundStyle(.secondary)
                            Text(e.message).font(.system(.caption, design: .monospaced)).lineLimit(4).textSelection(.enabled)
                        }
                    }
                } else {
                    Label("None", systemImage: "checkmark.circle").foregroundStyle(Theme.good)
                }
            }
        }
        .onAppear {
            keepAwake = model.keepAwake
            openAtLogin = MacSystem.opensAtLogin
            powerRestart = MacSystem.restartsAfterPowerFailure()
        }
    }
}
