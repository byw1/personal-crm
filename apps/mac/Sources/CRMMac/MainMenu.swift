import AppKit

/// The menu bar at the top of the screen while one of the app's windows is
/// in front. A menu bar–only app gets none by default, which would leave
/// ⌘W, ⌘Q, ⌘C and ⌘V dead in its windows.
@MainActor
enum MainMenu {
    static func install(target: AppDelegate) {
        let main = NSMenu()

        let app = NSMenu(title: Brand.name)
        app.addItem(withTitle: "About \(Brand.name)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(item("Check for Updates…", #selector(AppDelegate.menuCheckForUpdates), target: target))
        app.addItem(item("Open \(Brand.name) in Browser", #selector(AppDelegate.menuOpenCRM), key: "o", target: target))
        app.addItem(item("Reset Password…", #selector(AppDelegate.menuResetPassword), target: target))
        app.addItem(.separator())
        app.addItem(withTitle: "Hide \(Brand.name)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let others = app.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        others.keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(item("Quit \(Brand.name)…", #selector(AppDelegate.menuQuit), key: "q", target: target))
        add(app, to: main)

        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        add(edit, to: main)

        let go = NSMenu(title: "Go")
        for (index, screen) in Screen.allCases.enumerated() {
            let entry = item(screen.title, #selector(AppDelegate.menuShowScreen(_:)), key: "\(index + 1)", target: target)
            entry.tag = index
            go.addItem(entry)
        }
        add(go, to: main)

        let window = NSMenu(title: "Window")
        window.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        window.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        add(window, to: main)
        NSApp.windowsMenu = window

        let help = NSMenu(title: "Help")
        help.addItem(item("\(Brand.name) Help", #selector(AppDelegate.menuHelp), target: target))
        add(help, to: main)
        NSApp.helpMenu = help

        NSApp.mainMenu = main
    }

    private static func item(_ title: String, _ action: Selector, key: String = "", target: AnyObject) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.target = target
        return item
    }

    private static func add(_ menu: NSMenu, to main: NSMenu) {
        let holder = NSMenuItem(title: menu.title, action: nil, keyEquivalent: "")
        holder.submenu = menu
        main.addItem(holder)
    }
}
