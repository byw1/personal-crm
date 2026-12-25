# Design system

One look across the web app, the home screen icons and the Mac app. The
layout language (Inter, cool greys, grey trays holding white cards, glossy
buttons, a floating header) takes its cue from plaintiffstack.vercel.app,
which William picked as the reference.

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
- **Neutrals**: cool zinc greys (ink `#09090b`, muted `#65656d`, hairline
  `#ececef`). They replace Tailwind's `neutral` scale, so existing `neutral-*`
  classes already use them.
- **Type**: Inter (bundled via `@fontsource-variable/inter`, optical sizing on),
  slightly tight tracking, tighter still on headings. Big titles can be
  two-tone: the statement in ink, the second line in grey (see Today).
- **Cards are trays**: `Section` is a soft grey tray with its label on top,
  holding a white card. Keep labels short and in sentence case.
- **Buttons**: glossy gradient with a top highlight (`shadow-gloss`,
  `shadow-gloss-accent`), 9px corners.
- **Header**: a floating white pill on computers, a plain bar on phones.
- **Shadows**: `shadow-card` (resting), `shadow-lift` (the header, raised
  cards), `shadow-pop` (menus, the palette).
- **Motion**: `animate-fade-in`, `animate-rise-in`, `animate-pop-in`; all are
  switched off under `prefers-reduced-motion`.

## Text size and spacing

Settings → Region & display sets `data-text` and `data-spacing` on `<html>`
(`components/brand/comfort.tsx`, per device, before paint). Text size scales
the root font size, so use `rem` classes; the few px sizes (`text-[11px]`…) are
mapped to rem in `globals.css`, add a line there for a new one. Spacing scales
the padding, margin, gap and `space-*` steps from 1.5 to 6 through `--space` in
`tailwind.config.ts`.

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
