import AppKit
import SwiftUI

@main
struct CRMMacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        MenuBarExtra {
            MenuContent(showWindow: { delegate.showMain($0) })
                .environmentObject(delegate.model)
                .environmentObject(delegate.model.server)
                .environmentObject(delegate.model.updater)
        } label: {
            MenuBarIcon(server: delegate.model.server, updater: delegate.model.updater)
        }
        .menuBarExtraStyle(.window)
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let model = AppModel()
    private var windows: [String: NSWindow] = [:]
    private var mainScreen = Screen.home

    func applicationDidFinishLaunching(_ notification: Notification) {
        if CommandLine.arguments.contains("--self-test") {
            runSelfTest()
            return
        }
        AppLog.info("\(Brand.name) \(Brand.version) (\(Brand.build)) launched from \(Bundle.main.bundlePath)")
        if MacSystem.runningOutsideApplications {
            offerMoveToApplications()
        }
        Task { await model.launch() }
        if model.setupComplete {
            // Opened by hand (not at login): show the window so it's obvious it's running.
            if !launchedAtLogin { showMain(.home) }
        } else {
            showWelcome()
        }
    }

    /// Reopening the app from Finder or the Dock shows the window.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMain(mainScreen)
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard model.server.phase != .stopped else { return .terminateNow }
        Task {
            await model.server.stop()
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    private var launchedAtLogin: Bool {
        guard let event = NSAppleEventManager.shared().currentAppleEvent else { return false }
        return event.eventID == kAEOpenApplication
            && event.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
    }

    // MARK: Windows

    func showMain(_ screen: Screen) {
        mainScreen = screen
        if let window = windows["main"] {
            window.contentView = NSHostingView(rootView: mainView(screen))
            bringForward(window)
            return
        }
        let window = makeWindow(id: "main", title: Brand.name, size: NSSize(width: 980, height: 680), resizable: true) {
            mainView(screen)
        }
        window.setFrameAutosaveName("main")
        bringForward(window)
    }

    private func mainView(_ screen: Screen) -> some View {
        MainWindow(screen: screen)
            .environmentObject(model)
            .environmentObject(model.server)
            .environmentObject(model.updater)
    }

    func showWelcome() {
        let window = makeWindow(id: "welcome", title: "Welcome to \(Brand.name)", size: NSSize(width: 600, height: 600), resizable: false) {
            WelcomeView(finish: { [weak self] in
                self?.windows["welcome"]?.close()
            })
            .environmentObject(self.model)
            .environmentObject(self.model.server)
            .environmentObject(self.model.updater)
        }
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.styleMask.insert(.fullSizeContentView)
        bringForward(window)
    }

    private func makeWindow<V: View>(id: String, title: String, size: NSSize, resizable: Bool, @ViewBuilder content: () -> V) -> NSWindow {
        var style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable]
        if resizable { style.insert(.resizable) }
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: style, backing: .buffered, defer: false)
        window.title = title
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = NSHostingView(rootView: content())
        window.center()
        windows[id] = window
        return window
    }

    /// A menu bar app has no Dock icon; while a window is open it gets one,
    /// so it's in Cmd-Tab like any other app.
    private func bringForward(_ window: NSWindow) {
        NSApp.setActivationPolicy(.regular)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func windowWillClose(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if !self.windows.values.contains(where: { $0.isVisible }) {
                NSApp.setActivationPolicy(.accessory)
            }
        }
    }

    private func offerMoveToApplications() {
        let alert = NSAlert()
        alert.messageText = "Move \(Brand.name) to your Applications folder?"
        alert.informativeText = "It needs to live in Applications to open by itself when this Mac starts, and to update itself."
        alert.addButton(withTitle: "Move to Applications")
        alert.addButton(withTitle: "Not Now")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do { try MacSystem.moveToApplications() } catch { NSAlert(error: error).runModal() }
    }

    // MARK: Self-test

    /// `<App>.app/Contents/MacOS/<exe> --self-test`: start the server exactly
    /// as the app does, check that it answers (health, the setup page, the
    /// app's own API, a backup), stop, and exit 0 or 1. CI runs this on real
    /// Macs for every build. Point CRM_DATA_DIR at a temporary folder.
    private func runSelfTest() {
        Task {
            let server = model.server
            await server.start()
            var ok = await server.waitUntilRunning(timeout: 180)
            var notes: [String] = ["server: \(server.phase.label)"]
            if ok {
                ok = await Probe.httpOK(server.localURL.appendingPathComponent("setup"), timeout: 30)
                notes.append("setup page: \(ok)")
            }
            if ok {
                await model.refresh()
                ok = model.status != nil && model.backups != nil && model.access != nil
                notes.append("local api: \(ok)")
            }
            if ok {
                // The sync routes answer (empty lists: this reads no real Contacts).
                ok = await model.syncSelfTest()
                notes.append("sync api: \(ok)")
            }
            if ok {
                await model.backUpNow()
                ok = model.backups?.files.isEmpty == false
                notes.append("backup: \(ok)")
            }
            for n in notes { print("[self-test] \(n)") }
            print("[self-test] \(ok ? "OK" : "FAILED")")
            await server.stop()
            exit(ok ? 0 : 1)
        }
    }
}
