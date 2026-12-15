import AppKit
import Foundation
import ServiceManagement
import SystemConfiguration

/// The Mac-level settings a home server needs: open at login, stay awake,
/// come back after a power cut. Plus moving into /Applications.
enum MacSystem {
    // MARK: Open at login

    static var opensAtLogin: Bool { SMAppService.mainApp.status == .enabled }

    static func setOpensAtLogin(_ on: Bool) throws {
        if on {
            if SMAppService.mainApp.status != .enabled { try SMAppService.mainApp.register() }
        } else if SMAppService.mainApp.status == .enabled {
            try SMAppService.mainApp.unregister()
        }
    }

    // MARK: Stay awake

    private static var awakeActivity: NSObjectProtocol?

    /// Keep the Mac from idle-sleeping while the CRM runs. The display can
    /// still turn off.
    static func keepAwake(_ on: Bool) {
        if on, awakeActivity == nil {
            awakeActivity = ProcessInfo.processInfo.beginActivity(
                options: [.idleSystemSleepDisabled, .suddenTerminationDisabled],
                reason: "\(Brand.name) is serving your phone and laptop"
            )
        } else if !on, let activity = awakeActivity {
            ProcessInfo.processInfo.endActivity(activity)
            awakeActivity = nil
        }
    }

    // MARK: Restart after a power failure

    static func restartsAfterPowerFailure() -> Bool {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
        proc.arguments = ["-g"]
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = FileHandle.nullDevice
        guard (try? proc.run()) != nil else { return false }
        let out = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        proc.waitUntilExit()
        return out.split(separator: "\n").contains {
            let parts = $0.split(separator: " ", omittingEmptySubsequences: true)
            return parts.first == "autorestart" && parts.last == "1"
        }
    }

    /// macOS asks for an administrator password with its own prompt.
    /// Returns an error message, or nil when it worked or was cancelled.
    static func enableRestartAfterPowerFailure() -> String? {
        var error: NSDictionary?
        let script = NSAppleScript(source: "do shell script \"/usr/bin/pmset -a autorestart 1\" with administrator privileges")
        script?.executeAndReturnError(&error)
        if let error, (error[NSAppleScript.errorNumber] as? Int) != -128 {
            return error[NSAppleScript.errorMessage] as? String ?? "Couldn’t change the power setting."
        }
        return nil
    }

    static func openUsersAndGroups() {
        let modern = URL(string: "x-apple.systempreferences:com.apple.Users-Groups-Settings.extension")!
        if !NSWorkspace.shared.open(modern) {
            NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preferences.users")!)
        }
    }

    static func openFullDiskAccess() {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")!)
    }

    // MARK: Names and places

    /// "Williams-Mac-mini.local"
    static var localHostName: String? {
        guard let name = SCDynamicStoreCopyLocalHostName(nil) as String? else { return nil }
        return "\(name).local"
    }

    static var computerName: String {
        Host.current().localizedName ?? "this Mac"
    }

    static var iCloudDrive: URL? {
        let url = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Mobile Documents/com~apple~CloudDocs", isDirectory: true)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    /// Plugged-in drives, not the startup disk.
    static var externalVolumes: [URL] {
        let keys: [URLResourceKey] = [.volumeIsInternalKey, .volumeIsRootFileSystemKey, .volumeIsBrowsableKey]
        let volumes = FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: keys, options: [.skipHiddenVolumes]) ?? []
        return volumes.filter { url in
            guard let v = try? url.resourceValues(forKeys: Set(keys)) else { return false }
            return v.volumeIsRootFileSystem != true && v.volumeIsBrowsable == true && url.path.hasPrefix("/Volumes/")
        }
    }

    static var tailscaleInstalled: Bool {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: "io.tailscale.ipn.macos") != nil
            || NSWorkspace.shared.urlForApplication(withBundleIdentifier: "io.tailscale.ipn.macsys") != nil
            || FileManager.default.fileExists(atPath: "/Applications/Tailscale.app")
    }

    static func openTailscale() {
        for id in ["io.tailscale.ipn.macos", "io.tailscale.ipn.macsys"] {
            if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) {
                NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
                return
            }
        }
        NSWorkspace.shared.open(URL(string: "https://tailscale.com/download/mac")!)
    }

    // MARK: Installed location

    /// Running from the disk image or a translocated copy, where open at
    /// login and updates don't work.
    static var runningOutsideApplications: Bool {
        let path = Bundle.main.bundlePath
        return path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/")
    }

    static func moveToApplications() throws {
        let fm = FileManager.default
        let source = URL(fileURLWithPath: Bundle.main.bundlePath)
        var dir = URL(fileURLWithPath: "/Applications")
        if !fm.isWritableFile(atPath: dir.path) {
            dir = fm.homeDirectoryForCurrentUser.appendingPathComponent("Applications")
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        let destination = dir.appendingPathComponent(source.lastPathComponent)
        if fm.fileExists(atPath: destination.path) { try fm.removeItem(at: destination) }
        let ditto = Process()
        ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        ditto.arguments = [source.path, destination.path]
        try ditto.run()
        ditto.waitUntilExit()
        guard ditto.terminationStatus == 0 else {
            throw NSError(domain: "CRM", code: 1, userInfo: [NSLocalizedDescriptionKey: "Couldn’t copy \(Brand.name) into \(dir.path)."])
        }
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: destination, configuration: config) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
}
