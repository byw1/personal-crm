#!/usr/bin/env node
// Redraw the brand artwork from packages/brand/src/design.ts:
//   pnpm --filter @crm/brand build && node scripts/render-brand-assets.mjs
// Writes SVGs and PNGs to packages/brand/assets/ and the Mac app's
// AppIcon.png (apps/mac/scripts/build.sh turns that into the .icns) and the
// iPhone app's icon.
// Needs Playwright's Chromium to rasterise (npx playwright install chromium).
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { appIconSvg, markSvg, ACCENT, SURFACE } from '../packages/brand/dist/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = (p) => join(root, p);
mkdirSync(out('packages/brand/assets'), { recursive: true });

const svgs = {
  'packages/brand/assets/mark.svg': markSvg('currentColor'),
  'packages/brand/assets/mark-ink.svg': markSvg(SURFACE.ink),
  'packages/brand/assets/mark-ember.svg': markSvg(ACCENT[500]),
  'packages/brand/assets/app-icon.svg': appIconSvg(1024, 'square'),
  'packages/brand/assets/app-icon-macos.svg': appIconSvg(1024, 'macos'),
  'apps/web/public/favicon.svg': appIconSvg(64, 'square').replace('rx="0"', 'rx="14"'),
};
for (const [p, s] of Object.entries(svgs)) writeFileSync(out(p), s + '\n');

const pngs = [
  ['packages/brand/assets/app-icon-macos-1024.png', appIconSvg(1024, 'macos'), 1024],
  ['apps/mac/Resources/AppIcon.png', appIconSvg(1024, 'macos'), 1024],
  ['packages/brand/assets/app-icon-1024.png', appIconSvg(1024, 'square'), 1024],
  ['apps/ios/App/Assets.xcassets/AppIcon.appiconset/AppIcon.png', appIconSvg(1024, 'square'), 1024],
];

// CommonJS resolution so a globally installed Playwright (NODE_PATH) works too.
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [p, svg, size] of pngs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page
    .locator('svg')
    .first()
    .screenshot({ path: out(p), omitBackground: true });
  console.log('wrote', p);
}
await browser.close();
