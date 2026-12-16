import SwiftUI

/// Colours from packages/brand ("Ember"), shared by the app and its widgets.
enum Theme {
    static let accent = Color(red: 0.937, green: 0.353, blue: 0.235)
    static let accentLight = Color(red: 1.0, green: 0.478, blue: 0.349)
    static let accentDeep = Color(red: 0.851, green: 0.251, blue: 0.165)
    static let good = Color(red: 0.13, green: 0.68, blue: 0.42)
    static let warn = Color(red: 0.95, green: 0.62, blue: 0.10)
    static let bad = Color(red: 0.82, green: 0.13, blue: 0.30)

    static var gradient: LinearGradient {
        LinearGradient(colors: [accentLight, accentDeep], startPoint: .top, endPoint: .bottom)
    }

    /// A circle's colour name from the server (rose, amber, sky, emerald, violet, neutral).
    static func circle(_ name: String?) -> Color {
        switch name {
        case "rose": return Color(red: 0.96, green: 0.25, blue: 0.37)
        case "amber": return Color(red: 0.96, green: 0.62, blue: 0.04)
        case "sky": return Color(red: 0.05, green: 0.65, blue: 0.91)
        case "emerald": return Color(red: 0.06, green: 0.73, blue: 0.51)
        case "violet": return Color(red: 0.55, green: 0.36, blue: 0.96)
        default: return Color.gray
        }
    }

    static func health(_ h: String) -> Color {
        switch h {
        case "due": return bad
        case "soon": return warn
        case "ok": return good
        default: return Color.gray.opacity(0.5)
        }
    }

    /// A soft tint per person, the same one every time (like the web's avatars).
    static func tint(_ seed: String) -> Color {
        let palette: [Color] = [
            Color(red: 0.98, green: 0.80, blue: 0.75), Color(red: 0.99, green: 0.89, blue: 0.70),
            Color(red: 0.75, green: 0.90, blue: 0.82), Color(red: 0.76, green: 0.87, blue: 0.98),
            Color(red: 0.87, green: 0.82, blue: 0.98), Color(red: 0.97, green: 0.80, blue: 0.88),
        ]
        let n = seed.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) & 0x7fffffff }
        return palette[n % palette.count]
    }
}

/// Initials on a soft tint.
struct Avatar: View {
    let name: String
    let initials: String
    var size: CGFloat = 40

    var body: some View {
        Text(initials)
            .font(.system(size: size * 0.38, weight: .semibold, design: .rounded))
            .foregroundStyle(Color.black.opacity(0.7))
            .frame(width: size, height: size)
            .background(Theme.tint(name), in: Circle())
            .accessibilityHidden(true)
    }
}

/// The two linked rings from the logo.
struct Mark: View {
    var size: CGFloat = 64
    var body: some View {
        ZStack {
            Circle().stroke(Color.white, lineWidth: size * 0.09)
                .frame(width: size * 0.46, height: size * 0.46)
                .offset(x: -size * 0.12)
            Circle().stroke(Color.white.opacity(0.85), lineWidth: size * 0.09)
                .frame(width: size * 0.46, height: size * 0.46)
                .offset(x: size * 0.12)
        }
        .frame(width: size, height: size)
        .background(Theme.gradient, in: RoundedRectangle(cornerRadius: size * 0.23, style: .continuous))
        .accessibilityHidden(true)
    }
}
