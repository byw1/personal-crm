import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDb,
  migrationsFolder,
  notifications,
  openSqlite,
  saveBackupConfig,
  setSetting,
  upgradeOpen,
  type BackupRun,
  type Database,
} from '@crm/db';
import { allBackups, onDataDisk } from '@/server/ops/backup-files';
import { warnAboutBackups } from '@/server/ops/backup-runner';
import { backupHealth } from '@/server/ops/backup-health';

const now = new Date('2026-12-20T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const good = (h: number, patch: Partial<BackupRun> = {}): BackupRun => ({
  kind: 'nightly',
  ok: true,
  at: hoursAgo(h),
  ...patch,
});
const bad = (h: number): BackupRun => ({
  kind: 'nightly',
  ok: false,
  at: hoursAgo(h),
  error: 'The drive is full',
});

beforeEach(() => void vi.useFakeTimers({ now, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

describe('backup health', () => {
  const second = { dir: '/b', ok: false, error: 'not plugged in' };

  it('is good when the last backup ran and restored', () => {
    const check = {
      at: hoursAgo(5),
      ok: true,
      places: [{ place: 'main' as const, dir: '/a', ok: true }],
    };
    expect(backupHealth(good(4), good(4), true, { check }).health).toBe('good');
  });

  it('is bad when the test restore failed', () => {
    const check = {
      at: hoursAgo(5),
      ok: false,
      places: [{ place: 'main' as const, dir: '/a', ok: false, error: 'it’s damaged' }],
    };
    const h = backupHealth(good(4), good(4), true, { check });
    expect(h).toEqual({ health: 'bad', text: 'The test restore failed: it’s damaged' });
  });

  it('warns about the second folder first, and is bad after three days', () => {
    const last = good(4, { second });
    const of = (secondOkAt: string | null) =>
      backupHealth(last, last, true, { secondDir: '/b', secondOkAt }).health;
    expect(of(hoursAgo(28))).toBe('warn');
    expect(of(hoursAgo(80))).toBe('bad');
    expect(of(null)).toBe('bad');
    // A folder that was since changed isn't today's problem.
    expect(backupHealth(last, last, true, { secondDir: '/c', secondOkAt: null }).health).toBe(
      'good',
    );
  });
});

describe('the warning', () => {
  let db: Database;
  beforeEach(async () => {
    const sqlite = openSqlite(':memory:');
    await upgradeOpen(sqlite, { migrationsFolder: migrationsFolder(), log: () => {} });
    db = createDb(sqlite);
  });
  const sent = () => db.select().from(notifications).all();
  const record = (last: BackupRun, lastOk: BackupRun | null) => {
    setSetting(db, 'backup.last', last);
    if (lastOk) setSetting(db, 'backup.last_ok', lastOk);
  };

  it('stays quiet when backups work, and after a single failed try', () => {
    record(good(4), good(4));
    warnAboutBackups(db, now);
    record(bad(1), good(25));
    warnAboutBackups(db, now);
    expect(sent()).toEqual([]);
  });

  it('comes once a week while backups are broken', () => {
    record(bad(1), good(60));
    warnAboutBackups(db, now);
    warnAboutBackups(db, new Date(now.getTime() + 3_600_000));
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ kind: 'backup', url: '/settings/backups' });
    expect(sent()[0]!.body).toContain('The drive is full');
    warnAboutBackups(db, new Date(now.getTime() + 8 * 24 * 3_600_000));
    expect(sent()).toHaveLength(2);
  });

  it('says nothing when backups are turned off on purpose', () => {
    saveBackupConfig(db, { enabled: false });
    record(bad(1), good(600));
    warnAboutBackups(db, now);
    expect(sent()).toEqual([]);
  });
});

describe('the list of backups', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crm-backups-'));
    process.env.CRM_DATA_DIR = dir;
  });
  afterEach(() => {
    delete process.env.CRM_DATA_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it('shows each backup once, and says where it is', () => {
    const main = join(dir, 'main');
    const second = join(dir, 'second');
    for (const d of [main, second]) mkdirSync(d);
    const name = (n: number) => `personal-crm-nightly-2026-12-1${n}T03-00-00-000Z.sqlite`;
    writeFileSync(join(main, name(1)), 'a');
    writeFileSync(join(main, name(2)), 'b');
    writeFileSync(join(second, name(2)), 'b');
    writeFileSync(join(second, name(3)), 'c');
    const list = allBackups({ dir: main, secondDir: second } as Parameters<typeof allBackups>[0]);
    const where = Object.fromEntries(list.map((b) => [b.name, [b.alsoSecond, b.onlySecond]]));
    expect(where).toEqual({
      [name(1)]: [false, false],
      [name(2)]: [true, false],
      [name(3)]: [false, true],
    });
  });

  it('knows a folder on the data’s own disk, except cloud drives', () => {
    expect(onDataDisk(dir)).toBe(true);
    const cloud = join(dir, 'Library', 'CloudStorage', 'Drive');
    mkdirSync(cloud, { recursive: true });
    expect(onDataDisk(cloud)).toBe(false);
    expect(onDataDisk(join(dir, 'missing'))).toBe(false);
  });
});
