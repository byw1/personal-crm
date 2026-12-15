import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { closeDb, getDb } from '../src/client';
import { upgradeDatabase } from '../src/upgrade';
import {
  backupConfig,
  backupHistory,
  inspectBackup,
  isBackupDue,
  listBackups,
  restoreFromBackup,
  runBackup,
  saveBackupConfig,
} from '../src/backups';
import { backupFileName } from '../src/backup';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = join(here, '..', 'migrations');
const root = mkdtempSync(join(tmpdir(), 'crm-backups-'));
const dbPath = join(root, 'data', 'crm.sqlite');
const env = { CRM_DATA_DIR: join(root, 'data') } as NodeJS.ProcessEnv;

beforeAll(async () => {
  closeDb();
  await upgradeDatabase({ databasePath: dbPath, migrationsFolder: migrations, log: () => {} });
});
afterAll(() => {
  closeDb();
  rmSync(root, { recursive: true, force: true });
});

const addPerson = (name: string) =>
  getDb(dbPath)
    .$client.prepare(`insert into people (id, first_name) values (?, ?)`)
    .run(`per_${name}`, name);
const peopleNames = () =>
  (
    getDb(dbPath).$client.prepare('select first_name from people order by 1').all() as {
      first_name: string;
    }[]
  ).map((r) => r.first_name);

describe('isBackupDue', () => {
  const at = (s: string) => new Date(s);
  it('is due with no backup yet', () => {
    expect(isBackupDue(null, 3, at('2026-01-10T12:00:00'))).toBe(true);
  });
  it('waits for the hour, then wants one per day', () => {
    const last = at('2026-01-10T03:05:00');
    expect(isBackupDue(last, 3, at('2026-01-10T23:00:00'))).toBe(false);
    expect(isBackupDue(last, 3, at('2026-01-11T02:59:00'))).toBe(false);
    expect(isBackupDue(last, 3, at('2026-01-11T03:00:00'))).toBe(true);
  });
  it('catches up after a missed night', () => {
    expect(isBackupDue(at('2026-01-08T03:00:00'), 3, at('2026-01-10T01:00:00'))).toBe(true);
  });
});

describe('backups', () => {
  it('uses the data folder until one is picked', () => {
    const db = getDb(dbPath);
    expect(backupConfig(db, env)).toMatchObject({
      dir: join(root, 'data', 'backups'),
      custom: false,
      keep: 14,
      hour: 3,
    });
    saveBackupConfig(db, { dir: join(root, 'elsewhere'), keep: 2 });
    expect(backupConfig(db, env)).toMatchObject({ dir: join(root, 'elsewhere'), custom: true });
    saveBackupConfig(db, { dir: null });
    expect(backupConfig(db, env).custom).toBe(false);
  });

  it('writes a backup, records it and rotates nightly ones', async () => {
    const db = getDb(dbPath);
    addPerson('Ada');
    const dir = join(root, 'rot');
    // Two old nightly backups and one manual one.
    for (const [label, when] of [
      ['nightly', '2026-01-01T03:00:00Z'],
      ['nightly', '2026-01-02T03:00:00Z'],
      ['manual', '2026-01-01T09:00:00Z'],
    ] as const) {
      const f = join(dir, backupFileName(label, new Date(when)));
      mkdirSync(dir, { recursive: true });
      writeFileSync(f, 'x');
      utimesSync(f, new Date(when), new Date(when));
    }
    saveBackupConfig(db, { keep: 2 });
    const run = await runBackup(db, 'nightly', { dir, env });
    expect(run.ok).toBe(true);
    const list = listBackups(dir);
    expect(list.filter((b) => b.kind === 'nightly')).toHaveLength(2);
    expect(list[0]!.file).toBe(run.file);
    expect(list.some((b) => b.kind === 'manual')).toBe(true);
    expect(backupHistory(db).lastOk?.file).toBe(run.file);
  });

  it('records a failure with advice instead of throwing', async () => {
    const db = getDb(dbPath);
    const blocker = join(root, 'a-file');
    writeFileSync(blocker, 'not a folder');
    const run = await runBackup(db, 'manual', { dir: join(blocker, 'sub') });
    expect(run.ok).toBe(false);
    expect(run.error).toBeTruthy();
    expect(backupHistory(db).last?.ok).toBe(false);
    expect(backupHistory(db).lastOk?.ok).toBe(true);
  });

  it('refuses a file that is not a CRM database', () => {
    const f = join(root, 'junk.sqlite');
    writeFileSync(f, 'hello');
    expect(inspectBackup(f, migrations).ok).toBe(false);
  });

  it('restores a backup in place, keeping a copy of what it replaced', async () => {
    const db = getDb(dbPath);
    saveBackupConfig(db, { dir: join(root, 'restore-backups'), keep: 7 });
    const before = await runBackup(db, 'manual', { env });
    expect(peopleNames()).toEqual(['Ada']);
    addPerson('Grace');
    saveBackupConfig(getDb(dbPath), { keep: 9 });

    const result = await restoreFromBackup(before.file!, {
      databasePath: dbPath,
      migrationsFolder: migrations,
      env,
    });
    expect(peopleNames()).toEqual(['Ada']);
    // Machine settings survive the restore; the restore is recorded.
    expect(backupConfig(getDb(dbPath), env).keep).toBe(9);
    expect(backupHistory(getDb(dbPath)).lastRestore?.safetyCopy).toBe(result.safetyCopy);

    // And the restore can be undone from its safety copy.
    await restoreFromBackup(result.safetyCopy, {
      databasePath: dbPath,
      migrationsFolder: migrations,
      env,
    });
    expect(peopleNames()).toEqual(['Ada', 'Grace']);
  });
});
