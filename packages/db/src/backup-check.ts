import type Sqlite from 'better-sqlite3';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { copyFile, readFile } from 'node:fs/promises';
import { rmSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { BRAND } from '@crm/brand';
import {
  backupConfig,
  backupHistory,
  backupSecrets,
  countPeople,
  listBackups,
  migrationsFolder,
  saveBackupCheck,
} from './backups.js';
import {
  decryptBackupBytes,
  decryptBackupFile,
  isEncryptedBackup,
  type BackupKey,
} from './backup-crypto.js';
import type { Database } from './client.js';
import { forgetKnownKey, openBytes, openFile } from './driver.js';
import { upgradeOpen } from './upgrade.js';

/**
 * Backups that prove themselves.
 *
 * Once a week the newest backup in each folder is really restored: decrypted,
 * opened, checked page by page and link by link, brought forward to this
 * version's schema, and searched. Only the last step of a restore is left
 * out, replacing the live data. A backup nobody has opened is a hope.
 *
 * It happens in memory, so the test leaves nothing on disk. Only a backup too
 * big for that uses a scratch file next to the database.
 */

export interface BackupCheckPlace {
  place: 'main' | 'second';
  dir: string;
  file?: string;
  /** When the tested backup was taken. */
  backupAt?: string;
  ok: boolean;
  people?: number;
  error?: string;
}

export interface BackupCheck {
  at: string;
  ok: boolean;
  places: BackupCheckPlace[];
}

const DAY = 24 * 60 * 60 * 1000;
const IN_MEMORY_LIMIT = 128 * 1024 * 1024;

/** Weekly while it passes, daily while it doesn't. */
export function isBackupCheckDue(last: BackupCheck | null, now = new Date()): boolean {
  if (!last) return true;
  return now.getTime() - new Date(last.at).getTime() >= (last.ok ? 7 * DAY : DAY);
}

/** Restore `file` somewhere harmless. Throws, saying what's wrong with it. */
export async function testRestore(
  file: string,
  opts: {
    secrets?: { keys: BackupKey[]; passphrases: string[] };
    /** Where a scratch file may go. Only for big backups. */
    scratch: string;
    migrationsFolder?: string;
    inMemoryLimit?: number;
  },
): Promise<{ people: number }> {
  const migrations = opts.migrationsFolder ?? migrationsFolder();
  const encrypted = isEncryptedBackup(file);
  const small = statSync(file).size <= (opts.inMemoryLimit ?? IN_MEMORY_LIMIT);
  let sqlite: Sqlite.Database | undefined;
  try {
    if (small) {
      sqlite = openBytes(
        encrypted ? await decryptBackupBytes(file, opts.secrets ?? {}) : await readFile(file),
      );
    } else {
      if (encrypted) await decryptBackupFile(file, opts.scratch, opts.secrets ?? {});
      else await copyFile(file, opts.scratch);
      sqlite = openFile(opts.scratch, { fileMustExist: true });
    }

    const check = sqlite.pragma('integrity_check', { simple: true });
    if (check !== 'ok') throw new Error(`the file is damaged (${String(check)})`);
    const has = (t: string) =>
      !!sqlite!.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(t);
    if (!has('__drizzle_migrations') || !has('app_settings')) {
      throw new Error(`it isn’t a ${BRAND.name} database`);
    }
    const { last } = sqlite
      .prepare('select max(created_at) as last from __drizzle_migrations')
      .get() as { last: number | null };
    const shipped = readMigrationFiles({ migrationsFolder: migrations }).at(-1)?.folderMillis ?? 0;
    if (Number(last ?? 0) > shipped) {
      throw new Error(`it was made by a newer version of ${BRAND.name}`);
    }
    const broken = sqlite.pragma('foreign_key_check') as unknown[];
    if (broken.length) throw new Error(`${broken.length} rows point at missing rows`);

    await upgradeOpen(sqlite, { migrationsFolder: migrations, backupDir: null, log: () => {} });
    sqlite.prepare(`select count(*) from search_fts where search_fts match '"a"*'`).get();
    const people = countPeople(sqlite);
    if (people === null) throw new Error('the people are missing');
    return { people };
  } finally {
    sqlite?.close();
    if (!small) {
      forgetKnownKey(opts.scratch);
      for (const s of ['', '-wal', '-shm', '-journal']) rmSync(opts.scratch + s, { force: true });
    }
  }
}

/** Test the newest backup in each folder, and record how it went. Never throws. */
export async function checkBackups(
  db: Database,
  opts: { env?: NodeJS.ProcessEnv; migrationsFolder?: string } = {},
): Promise<BackupCheck> {
  const cfg = backupConfig(db, opts.env);
  const { lastOk } = backupHistory(db);
  const secrets = backupSecrets(db);
  const places: BackupCheckPlace[] = [];
  const dirs = [['main', cfg.dir], ...(cfg.secondDir ? [['second', cfg.secondDir]] : [])] as [
    'main' | 'second',
    string,
  ][];

  for (const [place, dir] of dirs) {
    const newest = listBackups(dir).find((b) => b.kind === 'nightly' || b.kind === 'manual');
    if (!newest) {
      places.push({ place, dir, ok: false, error: `There’s no backup in ${dir}.` });
      continue;
    }
    const result = { place, dir, file: newest.name, backupAt: newest.at };
    try {
      const { people } = await testRestore(newest.file, {
        secrets,
        scratch: `${db.$client.name}.check-${process.pid}-${Date.now()}`,
        migrationsFolder: opts.migrationsFolder,
      });
      // An intact file can still be the wrong one.
      const expected =
        lastOk?.file && basename(lastOk.file) === newest.name ? (lastOk.people ?? 0) : 0;
      if (people < Math.floor(expected * 0.9)) {
        throw new Error(`it has ${people} people, and there were ${expected} when it was taken`);
      }
      places.push({ ...result, ok: true, people });
    } catch (err) {
      const why = (err as Error)?.message ?? String(err);
      places.push({ ...result, ok: false, error: `${newest.name} doesn’t restore: ${why}` });
    }
  }
  const check = { at: new Date().toISOString(), ok: places.every((p) => p.ok), places };
  try {
    saveBackupCheck(db, check);
  } catch {
    /* recording is a nicety */
  }
  return check;
}
