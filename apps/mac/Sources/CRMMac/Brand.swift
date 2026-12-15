import SwiftUI

/// The product's name and look. The name comes from Info.plist, which
/// scripts/build.sh fills from packages/brand (the one place the name lives),
/// so a rename never touches Swift.
enum Brand {
    private static func info(_ key: String) -> String? {
        Bundle.main.object(forInfoDictionaryKey: key) as? String
    }

    /// "Personal CRM"
    static var name: String { info("CFBundleDisplayName") ?? info("CFBundleName") ?? "Personal CRM" }
    /// "personal-crm": file names and release downloads.
    static var slug: String { info("CRMSlug") ?? "personal-crm" }
    /// "owner/repo" on GitHub, for updates.
    static var repo: String { info("CRMRepo") ?? "byw1/personal-crm" }
    static var tagline: String { info("CRMTagline") ?? "People and relationships, on your own Mac." }
    static var version: String { info("CFBundleShortVersionString") ?? "0.0.0" }
    static var build: String { info("CFBundleVersion") ?? "0" }
    /// The git commit the bundled server was built from.
    static var commit: String? { info("CRMCommit").flatMap { $0.isEmpty ? nil : $0 } }

    /// The release download for this Mac's chip.
    static var dmgAssetName: String {
        #if arch(arm64)
        return "\(slug)-mac-apple-silicon.dmg"
        #else
        return "\(slug)-mac-intel.dmg"
        #endif
    }
}

/// Colours and shapes shared by every screen.
enum Theme {
    // "Ember", from packages/brand (#EF5A3C; icon gradient #FF7A59 → #D9402A).
    static let accent = Color(red: 0.937, green: 0.353, blue: 0.235)
    static let accentLight = Color(red: 1.0, green: 0.478, blue: 0.349)
    static let accentDeep = Color(red: 0.851, green: 0.251, blue: 0.165)
    static let good = Color(red: 0.13, green: 0.68, blue: 0.42)
    static let warn = Color(red: 0.95, green: 0.62, blue: 0.10)
    static let bad = Color(red: 0.82, green: 0.13, blue: 0.30)
    static let corner: CGFloat = 14

    static var gradient: LinearGradient {
        LinearGradient(colors: [accentLight, accentDeep], startPoint: .top, endPoint: .bottom)
    }
}
