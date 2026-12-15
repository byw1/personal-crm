import AppKit
import SwiftUI

/// The brand mark, two linked rings, drawn from the same numbers as
/// packages/brand/assets/mark.svg (a 100×100 box). Drawn as a vector at any
/// size, so it stays sharp in the menu bar and on Retina screens.
enum Mark {
    /// The mark in one colour. `template` makes it follow the menu bar's
    /// light or dark appearance.
    static func image(size: CGFloat, color: NSColor = .black, template: Bool = false, dimmed: Bool = false) -> NSImage {
        let image = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            let scale = rect.width / 100
            ctx.scaleBy(x: scale, y: scale)
            let alpha: CGFloat = dimmed ? 0.45 : 1
            // Left ring passes over the right one at the top, under it at the bottom.
            ring(ctx, center: 35, color: color.withAlphaComponent(alpha), gapCenter: 65, gapHalf: CGRect(x: 0, y: 50, width: 100, height: 50))
            ring(ctx, center: 65, color: color.withAlphaComponent(alpha * 0.82), gapCenter: 35, gapHalf: CGRect(x: 0, y: 0, width: 100, height: 50))
            return true
        }
        image.isTemplate = template
        return image
    }

    private static func ring(_ ctx: CGContext, center: CGFloat, color: NSColor, gapCenter: CGFloat, gapHalf: CGRect) {
        ctx.saveGState()
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineWidth(8.5)
        ctx.strokeEllipse(in: CGRect(x: center - 22, y: 28, width: 44, height: 44))
        // Cut where the other ring crosses over this one.
        ctx.clip(to: gapHalf)
        ctx.setBlendMode(.clear)
        ctx.setLineWidth(14.5)
        ctx.strokeEllipse(in: CGRect(x: gapCenter - 22, y: 28, width: 44, height: 44))
        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }
}

/// The mark in white, for the gradient tile (BrandMark).
struct MeetingMark: View {
    var body: some View {
        GeometryReader { geo in
            Image(nsImage: Mark.image(size: max(geo.size.width, 1), color: .white))
                .resizable()
                .interpolation(.high)
        }
        .aspectRatio(1, contentMode: .fit)
    }
}
