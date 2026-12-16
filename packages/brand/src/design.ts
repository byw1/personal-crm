/**
 * The visual identity: colours and the logo mark, as plain data so every
 * surface draws the same thing (the web app, the home screen icons, the Mac
 * app's Dock icon, the DMG). Nothing here depends on the product name, so a
 * rename never needs new artwork.
 */

/** Ember: the one accent colour. Warm, human, easy to spot in a Dock. */
export const ACCENT = {
  50: '#fff5f2',
  100: '#ffe7e0',
  200: '#ffcdbf',
  300: '#ffa68f',
  400: '#fb7c5f',
  500: '#ef5a3c',
  600: '#d9402a',
  700: '#b53220',
  800: '#912d1f',
  900: '#77291f',
  950: '#41120b',
} as const;

/**
 * Cool, quiet neutrals (zinc-like): near-black ink, soft grey trays, hairline
 * borders. They replace Tailwind's grey `neutral` scale, so every screen picks
 * them up without class changes.
 */
export const NEUTRAL = {
  50: '#fafafa',
  100: '#f4f4f5',
  200: '#ececef',
  300: '#dcdce0',
  400: '#a1a1aa',
  500: '#65656d',
  600: '#52525b',
  700: '#3f3f46',
  800: '#27272a',
  900: '#18181b',
  950: '#09090b',
} as const;

/** The icon's background: a soft top-to-bottom ember gradient. */
export const ICON_GRADIENT = { from: '#ff7a59', to: ACCENT[600] } as const;

/** Page backgrounds, for theme-color, the manifest and the Mac app window. */
export const SURFACE = {
  light: NEUTRAL[50],
  dark: NEUTRAL[950],
  ink: NEUTRAL[950],
} as const;

/**
 * The mark: two people, linked. Two rings in a 100×100 box that weave through
 * each other: the left one passes over at the top, the right one at the bottom.
 */
export const MARK = {
  viewBox: '0 0 100 100',
  left: { cx: 35, cy: 50 },
  right: { cx: 65, cy: 50 },
  r: 22,
  stroke: 8.5,
  /** Clear space either side of a ring where it passes over the other. */
  gap: 3,
} as const;

/**
 * The mark's shapes as SVG markup (no <svg> wrapper). `color` is any CSS
 * colour; `currentColor` follows the text. `id` keeps mask ids unique when the
 * mark appears more than once on a page.
 */
export function markShapes(color = 'currentColor', id = 'm'): string {
  const { left: l, right: r, r: rad, stroke, gap } = MARK;
  const cut = stroke + gap * 2;
  const ring = (c: { cx: number; cy: number }, extra = '') =>
    `<circle cx="${c.cx}" cy="${c.cy}" r="${rad}" fill="none" stroke-width="${stroke}" ${extra}/>`;
  const cutter = (c: { cx: number; cy: number }, y: number, h: number) =>
    `<circle cx="${c.cx}" cy="${c.cy}" r="${rad}" fill="none" stroke="#000" stroke-width="${cut}" clip-path="url(#${id}-c${y})"/>` +
    '';
  return [
    `<defs>`,
    `<clipPath id="${id}-c0"><rect x="0" y="0" width="100" height="50"/></clipPath>`,
    `<clipPath id="${id}-c50"><rect x="0" y="50" width="100" height="50"/></clipPath>`,
    // The right ring, cut where the left passes over it (top).
    `<mask id="${id}-r" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/>${cutter(l, 0, 50)}</mask>`,
    // The left ring, cut where the right passes over it (bottom).
    `<mask id="${id}-l" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/>${cutter(r, 50, 50)}</mask>`,
    `</defs>`,
    ring(l, `stroke="${color}" mask="url(#${id}-l)"`),
    ring(r, `stroke="${color}" stroke-opacity="0.82" mask="url(#${id}-r)"`),
  ].join('');
}

/** A standalone mark, e.g. for a favicon or a README. */
export function markSvg(color = 'currentColor'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK.viewBox}">${markShapes(color)}</svg>`;
}

export type IconStyle =
  /** Full-bleed square: iOS and Android round it themselves. */
  | 'square'
  /** Maskable PWA icon: mark kept inside the middle 80% safe zone. */
  | 'maskable'
  /** macOS Big Sur grid: 824px rounded body on a 1024 canvas, with a soft shadow. */
  | 'macos';

/**
 * The app icon as a full SVG document at `size` px. One source for the PWA
 * icons, the favicon and the Mac app's AppIcon.png.
 */
export function appIconSvg(size: number, style: IconStyle = 'square'): string {
  const s = size;
  const body = style === 'macos' ? s * (824 / 1024) : s;
  const off = (s - body) / 2;
  const radius = style === 'macos' ? body * 0.2237 : 0;
  // How big the mark sits inside the body.
  const markScale = style === 'maskable' ? 0.52 : 0.66;
  const m = body * markScale;
  const mx = off + (body - m) / 2;
  const my = off + (body - m) / 2;
  const shadow =
    style === 'macos'
      ? `<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${s * 0.01}" stdDeviation="${s * 0.012}" flood-color="#000" flood-opacity="0.28"/></filter>`
      : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ICON_GRADIENT.from}"/><stop offset="1" stop-color="${ICON_GRADIENT.to}"/></linearGradient>
<linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.18"/><stop offset="0.5" stop-color="#fff" stop-opacity="0"/></linearGradient>
${shadow}
</defs>
<rect x="${off}" y="${off}" width="${body}" height="${body}" rx="${radius}" fill="url(#bg)"${style === 'macos' ? ' filter="url(#sh)"' : ''}/>
<rect x="${off}" y="${off}" width="${body}" height="${body}" rx="${radius}" fill="url(#gloss)"/>
<svg x="${mx}" y="${my}" width="${m}" height="${m}" viewBox="${MARK.viewBox}">${markShapes('#ffffff', 'icon')}</svg>
</svg>`;
}
