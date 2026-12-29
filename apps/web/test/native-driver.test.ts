import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import nextConfig from '../next.config.mjs';

/**
 * A native driver that Next compiles into its own files works only while the
 * app stays in the folder it was built in, so it passes on Linux and breaks in
 * the Mac app. Next matches packages by the folder they live in, which for an
 * alias (`"a": "npm:b@1"`) is `b`, not `a`.
 */
describe('packages Next must not bundle', () => {
  it('lists the real name behind every alias', () => {
    const external = nextConfig.serverExternalPackages ?? [];
    const { dependencies } = JSON.parse(
      readFileSync(join(__dirname, '../package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };
    const aliases = Object.entries(dependencies).flatMap(([name, spec]) => {
      const real = /^npm:(.+)@[^@]+$/.exec(spec)?.[1];
      return real && external.includes(name) ? [real] : [];
    });
    expect(aliases).toContain('better-sqlite3-multiple-ciphers');
    expect(external).toEqual(expect.arrayContaining(aliases));
  });
});
