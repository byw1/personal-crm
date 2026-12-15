import AppKit
import CoreImage.CIFilterBuiltins
import SwiftUI

// MARK: - Brand mark

/// The app's mark: two people on the brand gradient. Same drawing as the icon.
struct BrandMark: View {
    var size: CGFloat = 44

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
                .fill(Theme.gradient)
                .shadow(color: Theme.accent.opacity(0.35), radius: size * 0.12, y: size * 0.06)
            MeetingMark().frame(width: size * 0.62, height: size * 0.62)
        }
        .frame(width: size, height: size)
    }
}

/// The brand mark: two white circles that overlap, two people meeting, with
/// the overlap a softer lens. Same drawing as packages/brand/assets/mark.svg.
struct MeetingMark: View {
    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let d = w * 0.62
            ZStack(alignment: .topLeading) {
                circle(d, x: 0, y: (w - d) / 2).fill(.white)
                circle(d, x: w - d, y: (w - d) / 2).fill(.white)
                // The lens where they overlap, a softer tint of the accent.
                circle(d, x: 0, y: (w - d) / 2).fill(Theme.accentLight.opacity(0.28))
                    .mask(circle(d, x: w - d, y: (w - d) / 2))
            }
        }
        .aspectRatio(1, contentMode: .fit)
    }

    private func circle(_ d: CGFloat, x: CGFloat, y: CGFloat) -> some Shape {
        Circle().path(in: CGRect(x: x, y: y, width: d, height: d))
    }
}

// MARK: - Status

enum Tone {
    case good, warn, bad, idle

    var color: Color {
        switch self {
        case .good: return Theme.good
        case .warn: return Theme.warn
        case .bad: return Theme.bad
        case .idle: return .secondary
        }
    }

    init(health: String?) {
        switch health {
        case "good": self = .good
        case "bad": self = .bad
        case "warn": self = .warn
        default: self = .idle
        }
    }
}

struct StatusDot: View {
    var tone: Tone
    var pulsing = false
    @State private var on = false

    var body: some View {
        Circle()
            .fill(tone.color)
            .frame(width: 8, height: 8)
            .overlay(
                Circle().stroke(tone.color.opacity(0.4), lineWidth: 4).scaleEffect(on ? 2.2 : 1).opacity(on ? 0 : 1)
            )
            .onAppear {
                guard pulsing else { return }
                withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) { on = true }
            }
    }
}

struct StatusPill: View {
    @ObservedObject var server: ServerController

    var body: some View {
        HStack(spacing: 7) {
            StatusDot(tone: tone, pulsing: !server.phase.isRunning && !isBlocked)
            Text(server.phase.isRunning ? "Running" : server.phase.label)
                .font(.callout.weight(.medium))
                .lineLimit(1)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(Capsule().fill(tone.color.opacity(0.12)))
    }

    private var isBlocked: Bool {
        if case .blocked = server.phase { return true }
        return false
    }

    private var tone: Tone {
        switch server.phase {
        case .running: return .good
        case .blocked: return .bad
        case .stopped: return .idle
        default: return .warn
        }
    }
}

// MARK: - Layout

struct Card<Content: View>: View {
    var title: String?
    var systemImage: String?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let title {
                Label(title, systemImage: systemImage ?? "circle")
                    .labelStyle(CardTitleStyle(showIcon: systemImage != nil))
            }
            content
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Theme.corner, style: .continuous)
                .fill(Color(nsColor: .controlBackgroundColor))
                .shadow(color: .black.opacity(0.06), radius: 6, y: 2)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Theme.corner, style: .continuous)
                .strokeBorder(Color.primary.opacity(0.06))
        )
    }
}

private struct CardTitleStyle: LabelStyle {
    var showIcon: Bool
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            if showIcon { configuration.icon.foregroundStyle(Theme.accent) }
            configuration.title
        }
        .font(.caption.weight(.semibold))
        .textCase(.uppercase)
        .foregroundStyle(.secondary)
    }
}

struct PageHeader: View {
    var title: String
    var subtitle: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.largeTitle.weight(.bold))
            Text(subtitle).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct InfoRow<Value: View>: View {
    var label: String
    @ViewBuilder var value: Value

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(.secondary).frame(width: 130, alignment: .leading)
            value.frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
        }
        .font(.callout)
    }
}

struct BannerView: View {
    var banner: AppModel.Banner
    var dismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: banner.tone == .good ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                .foregroundStyle(banner.tone == .good ? Theme.good : Theme.bad)
            Text(banner.text).fixedSize(horizontal: false, vertical: true)
            Spacer()
            Button(action: dismiss) { Image(systemName: "xmark") }.buttonStyle(.plain).foregroundStyle(.secondary)
        }
        .font(.callout)
        .padding(12)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill((banner.tone == .good ? Theme.good : Theme.bad).opacity(0.1))
        )
    }
}

// MARK: - Buttons

struct PrimaryButtonStyle: ButtonStyle {
    var wide = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 18)
            .padding(.vertical, 9)
            .frame(maxWidth: wide ? .infinity : nil)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Theme.gradient))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
    static var primaryWide: PrimaryButtonStyle { PrimaryButtonStyle(wide: true) }
}

// MARK: - QR codes

struct QRCodeView: View {
    var text: String
    var size: CGFloat = 160

    var body: some View {
        Group {
            if let image = QRCode.image(for: text) {
                Image(nsImage: image)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
            } else {
                Image(systemName: "qrcode").resizable().scaledToFit().foregroundStyle(.secondary)
            }
        }
        .frame(width: size, height: size)
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.primary.opacity(0.08)))
        .accessibilityLabel("QR code for \(text)")
    }
}

enum QRCode {
    static func image(for text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        let scaled = output.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        let rep = NSCIImageRep(ciImage: scaled)
        let image = NSImage(size: rep.size)
        image.addRepresentation(rep)
        return image
    }
}

struct CopyButton: View {
    var text: String
    @State private var copied = false

    var body: some View {
        Button {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            copied = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { copied = false }
        } label: {
            Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
        }
        .controlSize(.small)
    }
}
