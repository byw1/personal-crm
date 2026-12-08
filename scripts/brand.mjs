#!/usr/bin/env node
// Print one field of the brand constant, for shell scripts and CI:
//   node scripts/brand.mjs name   → Personal CRM
// Reads the built package (run `pnpm --filter @crm/brand build` first).
import { BRAND } from '../packages/brand/dist/index.js';

const key = process.argv[2];
if (!key || !(key in BRAND)) {
  console.error(`usage: brand.mjs <${Object.keys(BRAND).join('|')}>`);
  process.exit(2);
}
console.log(BRAND[key]);
