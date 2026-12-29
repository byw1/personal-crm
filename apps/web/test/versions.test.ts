import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, migrationsFolder, openSqlite, upgradeDatabase, type Database } from '@crm/db';
import { describeVersions, manualSteps, type GitHubRelease } from '@/server/ops/versions';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const release = (version: string, patch: Partial<GitHubRelease> = {}): GitHubRelease => ({
  tag_name: `v${version}`,
  html_url: `https://example.com/v${version}`,
  body: 'Notes',
  draft: false,
  prerelease: version.includes('-'),
  published_at: '2026-12-20T00:00:00Z',
  assets: [{ name: 'personal-crm-mac-apple-silicon.dmg' }],
  ...patch,
});

let db: Database;
let last: number;
/** The last migration before Open loops (0010), however many come after it. */
let beforeLoops: number;
beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crm-versions-'));
  dirs.push(dir);
  const file = join(dir, 'crm.sqlite');
  await upgradeDatabase({
    databasePath: file,
    migrationsFolder: migrationsFolder(),
    log: () => {},
  });
  db = createDb(openSqlite(file));
  last = (
    db.$client.prepare('select max(created_at) as at from __drizzle_migrations').get() as {
      at: number;
    }
  ).at;
  beforeLoops = (
    db.$client
      .prepare(
        'select created_at as at from __drizzle_migrations order by created_at limit 1 offset 9',
      )
      .get() as { at: number }
  ).at;
});

describe('describeVersions', () => {
  // 0.2.0 is running. 0.1.1 has the same database, 0.1.0 is from before Open
  // loops, 0.0.9 is from before undos existed.
  const list = (
    releases: GitHubRelease[],
    opts: { mode?: 'app' | 'docker'; arch?: string; encrypted?: boolean } = {},
  ) =>
    describeVersions(releases, {
      db,
      mode: opts.mode ?? 'docker',
      arch: opts.arch ?? 'arm64',
      encrypted: opts.encrypted,
      current: '0.2.0',
      lastMigration: (ref) => ({ 'v0.1.1': last, 'v0.1.0': beforeLoops, 'v0.0.9': 1 })[ref] ?? null,
    });

  it('sorts by version, and says which one is running and which is newest', () => {
    const v = list([release('0.2.0'), release('0.10.0'), release('0.3.0'), release('0.1.1')]);
    expect(v.map((x) => [x.version, x.direction, x.latest])).toEqual([
      ['0.10.0', 'newer', true],
      ['0.3.0', 'newer', false],
      ['0.2.0', 'current', false],
      ['0.1.1', 'older', false],
    ]);
  });

  it('says what going back removes, and when it can’t be done', () => {
    const [same, behind, ancient, unknown] = list([
      release('0.1.1'),
      release('0.1.0'),
      release('0.0.9'),
      release('0.0.8'),
    ]);
    expect(same).toMatchObject({ blocked: null, loses: [] });
    expect(behind!.blocked).toBeNull();
    expect(behind!.loses.at(-1)).toMatch(/Open loops/);
    expect(ancient!.blocked).toMatch(/can’t go back this far/);
    expect(unknown!.blocked).toMatch(/Couldn’t check/);
  });

  it('won’t go back to a version that can’t open encrypted data', () => {
    const [current, old] = list([release('0.2.0'), release('0.1.1')], { encrypted: true });
    expect(current!.blocked).toBeNull();
    expect(old!.blocked).toMatch(/Turn encryption off first/);
  });

  it('hides drafts and test versions', () => {
    const v = list([release('0.4.0', { draft: true }), release('0.3.0-rc.1'), release('0.2.0')]);
    expect(v.map((x) => x.version)).toEqual(['0.2.0']);
  });

  it('needs a download for this chip in the Mac app', () => {
    const only = [release('0.3.0')];
    expect(list(only, { mode: 'app', arch: 'arm64' })[0]!.blocked).toBeNull();
    expect(list(only, { mode: 'app', arch: 'x64' })[0]!.blocked).toMatch(/no download/);
  });
});

it('gives the commands for Docker and source installs', () => {
  expect(manualSteps('docker', { version: '0.1.0', ref: 'v0.1.0' })).toContain('CRM_TAG=0.1.0');
  expect(manualSteps('source', { version: '0.1.0', ref: 'v0.1.0' })).toContain('checkout v0.1.0');
});
