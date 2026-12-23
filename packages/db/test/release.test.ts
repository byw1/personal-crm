import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error a plain script, no types
import * as release from '../../../scripts/release.mjs';

const { brokenPromise, cutChangelog, nextVersion, notesFor } = release;
const none = { newMigrations: [], irreversible: [] };

describe('release.mjs', () => {
  it('works out the next version', () => {
    expect(nextVersion('0.1.0', 'minor', { released: false })).toBe('0.1.0');
    expect(nextVersion('0.1.9', 'patch')).toBe('0.1.10');
    expect(nextVersion('0.9.3', 'minor')).toBe('0.10.0');
    expect(nextVersion('0.9.3', 'major')).toBe('1.0.0');
    expect(nextVersion('1.0.0-rc.1', 'patch')).toBe('1.0.0');
    expect(nextVersion('0.9.3', '1.0.0-rc.1')).toBe('1.0.0-rc.1');
    expect(() => nextVersion('0.9.3', 'big')).toThrow(/patch, minor, major/);
  });

  it('refuses a number that promises too little', () => {
    const change = { newMigrations: ['0011_gifts'], irreversible: [] };
    expect(brokenPromise('0.1.0', '0.1.1', none)).toBeNull();
    expect(brokenPromise('0.1.0', '0.1.1', change)).toMatch(/at least a minor/);
    expect(brokenPromise('0.1.0', '0.2.0', change)).toBeNull();
    const forGood = { newMigrations: ['0011_gifts'], irreversible: ['0011_gifts'] };
    expect(brokenPromise('0.1.0', '0.2.0', forGood)).toMatch(/major/);
    expect(brokenPromise('0.1.0', '1.0.0', forGood)).toBeNull();
  });

  it('moves the unreleased notes under the version, and finds them again', () => {
    const text = '# Changelog\n\n## Unreleased\n\n- Gifts\n\n## 0.1.0 (2026-12-01)\n\n- First\n';
    const cut = cutChangelog(text, '0.2.0', '2026-12-24');
    expect(cut).toBe(
      '# Changelog\n\n## Unreleased\n\n## 0.2.0 (2026-12-24)\n\n- Gifts\n\n## 0.1.0 (2026-12-01)\n\n- First\n',
    );
    expect(notesFor(cut, '0.2.0')).toBe('- Gifts');
    expect(notesFor(cut, '0.1.0')).toBe('- First');
    expect(notesFor(cut, '0.1')).toBeNull();
    expect(() => cutChangelog(cut, '0.3.0', '2026-12-25')).toThrow(/nothing under/);
    expect(cutChangelog(cut, '0.3.0', '2026-12-25', '- From PRs')).toContain(
      '## 0.3.0 (2026-12-25)\n\n- From PRs\n\n## 0.2.0',
    );
    expect(cutChangelog('## Unreleased\n\n- Only\n', '0.1.0', 'd')).toBe(
      '## Unreleased\n\n## 0.1.0 (d)\n\n- Only\n',
    );
  });

  it('has an Unreleased heading to write under', () => {
    const file = fileURLToPath(new URL('../../../CHANGELOG.md', import.meta.url));
    expect(readFileSync(file, 'utf8')).toMatch(/^## Unreleased$/m);
  });
});
