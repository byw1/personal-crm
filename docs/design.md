# Design system

One look across the web app, the home screen icons and the Mac app.

## Source of truth

`packages/brand/src/design.ts` holds the colours (`ACCENT`, `NEUTRAL`, `SURFACE`,
`ICON_GRADIENT`) and the logo mark (`MARK`, `markShapes`, `appIconSvg`). Nothing
there depends on the product name, so a rename (`BRAND.name`) needs no new art.

After changing the mark or colours, redraw the files:

```sh
pnpm --filter @crm/brand build && node scripts/render-brand-assets.mjs
```

That writes `packages/brand/assets/*` (SVG mark, 1024px icons), the favicon and
`apps/mac/Resources/AppIcon.png` (the Mac build turns it into the `.icns`). The
PWA icons under `/icons/*` are drawn from the same function at request time.

## Tokens

- **Accent, "Ember"**: `accent-500` `#ef5a3c`. Use it sparingly: the active tab,
  focus rings, links, the one call to action (`accentButtonClass`).
- **Neutrals**: warm stone. They replace Tailwind's `neutral` scale, so existing
  `neutral-*` classes already use them.
- **Type**: the system font (SF Pro on Apple), `font-display` for headings.
- **Shadows**: `shadow-card` (resting), `shadow-lift` (hover, cards on glow),
  `shadow-pop` (menus, the palette).
- **Motion**: `animate-fade-in`, `animate-rise-in`, `animate-pop-in`; all are
  switched off under `prefers-reduced-motion`.

## Dark mode

Follows the system. The header's theme button cycles system → light → dark and
stores the choice in `localStorage`; `ThemeScript` applies it as a class on
`<html>` before paint. Write `dark:` classes as usual: they work either way.

## Components

Build new screens from `apps/web/src/components/ui.tsx`: `inputClass`,
`buttonClass`, `quietButtonClass`, `accentButtonClass`, `Section`, `PageHeader`,
`EmptyState`, `Skeleton`, `SkeletonRows`, `Spinner`, `Avatar`, `Tag`,
`CircleBadge`. The logo lives in `components/brand/logo.tsx` (`Logo`, `AppTile`,
`Mark`).
