import SqliteCtor from 'better-sqlite3';
import type Sqlite from 'better-sqlite3';
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '@crm/brand';
import { isDemo, nativeBinding } from './client.js';

/**
 * A consistent copy of a live database, taken with SQLite's online backup
 * API: safe while the app is running and writing, and the result is a normal
 * SQLite file. Restoring is copying it back over the database file while the
 * app is stopped.
 */
export async function backupTo(sqlite: Sqlite.Database, file: string): Promise<string> {
  if (isDemo()) throw new Error('The demo keeps nothing on disk.');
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
