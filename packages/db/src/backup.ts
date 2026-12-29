import SqliteCtor from 'better-sqlite3';
import type Sqlite from 'better-sqlite3';
import { mkdirSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '@crm/brand';
import { ENCRYPTED_SUFFIX, encryptBackupFile } from './backup-crypto.js';
import { backupKeyFor, recoveryKeyOf } from './backup-key.js';
import { nativeBinding } from './driver.js';
import { plainPages } from './pages.js';

/**
 * A consistent copy of a live database, taken with SQLite's online backup
 * API: safe while the app is running and writing, and the result is a normal
 * SQLite file. Restoring is copying it back over the database file while the
 * app is stopped.
 */
export async function backupTo(sqlite: Sqlite.Database, file: string): Promise<string> {
  mkdirSync(join(file, '..'), { recursive: true });
  await sqlite.backup(file);
  // The copy inherits WAL mode; switch it to a plain rollback journal so the
  // backup is one self-contained file that never grows -wal/-shm siblings.
  const copy = new SqliteCtor(file, { nativeBinding: nativeBinding() });
  try {
    copy.pragma('journal_mode = DELETE');
  } finally {
    copy.close();
  }
  return file;
}

/**
 * Back up to `target`, locked when this database's backups are: then the file
 * is `<target>.enc`. Returns the file written. The backup folder may be an
 * external drive or iCloud, so it never holds an unencrypted copy, not even
 * for a moment.
 */
export async function writeBackup(sqlite: Sqlite.Database, target: string): Promise<string> {
  const key = backupKeyFor(sqlite);
  if (!key) return backupTo(sqlite, target);
  const file = target + ENCRYPTED_SUFFIX;
  mkdirSync(join(file, '..'), { recursive: true });
  const recovery = recoveryKeyOf(sqlite);
  if (recovery) {
    // Page by page from the live file: nothing plain touches a disk.
    await encryptBackupFile(plainPages(sqlite, recovery), file, key);
    return file;
  }
  // The database itself is plain, so a plain copy next to it gives nothing away.
  const scratch = `${sqlite.memory ? file : sqlite.name}.backup-${process.pid}-${Date.now()}`;
  try {
    await backupTo(sqlite, scratch);
    await encryptBackupFile(scratch, file, key);
    return file;
  } finally {
    rmSync(scratch, { force: true });
  }
}

/** `personal-crm-<label>-<timestamp>.sqlite` in `dir`. */
export function backupFileName(label: string, at = new Date()): string {
  const stamp = at.toISOString().replace(/[:.]/g, '-');
  return `${BRAND.slug}-${label}-${stamp}.sqlite`;
}

/** Keep the newest `keep` backups in `dir` whose names contain `label`. Best effort. */
export function pruneBackups(dir: string, keep: number, label = ''): void {
  try {
    const files = readdirSync(dir)
      .filter(
        (f) =>
          f.startsWith(`${BRAND.slug}-`) &&
          (f.endsWith('.sqlite') || f.endsWith('.sqlite.enc')) &&
          f.includes(label),
      )
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(Math.max(1, keep))) unlinkSync(join(dir, f));
  } catch {
    /* pruning is best-effort */
  }
}
