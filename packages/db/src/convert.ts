import type Sqlite from 'better-sqlite3';
import {
  closeSync,
  fsyncSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { isEncryptedDatabase } from './database-key.js';
import { applyKey, forgetKnownKey, keyFor, nativeBinding, rekey } from './driver.js';
import SqliteCtor from 'better-sqlite3';

/**
 * Turning a database file into an encrypted one, or back.
 *
 * SQLite can do this in place, but a power cut half way through a large file is
 * a bad moment to find out how well that works. So: copy, convert the copy,
 * check it row for row, and swap it in with one rename. Until that rename the
 * original is untouched.
 */

export class DatabaseInUseError extends Error {
  constructor() {
    super(
      'Something else has the database open, so nothing was changed. Stop the CRM (and anything ' +
        'reading its database), then try again.',
    );
    this.name = 'DatabaseInUseError';
  }
}

const open = (path: string) =>
  new SqliteCtor(path, { fileMustExist: true, nativeBinding: nativeBinding() });

/** Rows per table, to compare a copy with its original. */
function rowCounts(sqlite: Sqlite.Database): string {
  const tables = sqlite
    .prepare(`select name from sqlite_master where type = 'table' order by name`)
    .all() as { name: string }[];
  return JSON.stringify(
    tables.map(({ name }) => [
      name,
      (
        sqlite.prepare(`select count(*) as n from "${name.replace(/"/g, '""')}"`).get() as {
          n: number;
        }
      ).n,
    ]),
  );
}

/**
 * Give a file that nobody has open a new key, or none (`to: null`), and check
 * that it opens and is intact afterwards.
 */
export function convertCopy(path: string, from: string | null, to: string | null): void {
  let sqlite = open(path);
  let before: string;
  try {
    if (from) applyKey(sqlite, from);
    sqlite.pragma('journal_mode = DELETE');
    before = rowCounts(sqlite);
    rekey(sqlite, to);
  } finally {
    sqlite.close();
  }
  // A SQLite build without encryption ignores the key without a word.
  if (isEncryptedDatabase(path) !== !!to) {
    throw new Error(to ? 'the copy didn’t get encrypted' : 'the copy is still encrypted');
  }
  sqlite = open(path);
  try {
    if (to) applyKey(sqlite, to);
    const check = sqlite.pragma('quick_check', { simple: true });
    if (check !== 'ok') throw new Error(`the converted copy is damaged (${String(check)})`);
    if (rowCounts(sqlite) !== before) throw new Error('the converted copy is missing rows');
  } finally {
    sqlite.close();
  }
}

/**
 * Convert the database at `path`. Every connection in this process must be
 * closed first (closeDb). Refuses, changing nothing, while another process has
 * it open.
 */
export function convertDatabase(path: string, to: string | null): void {
  const from = keyFor(path)?.recoveryKey ?? null;
  const size = statSync(path).size;
  const disk = statfsSync(dirname(path));
  // The copy, and as much again for the journal while it's converted.
  if (disk.bavail * disk.bsize < size * 2.2 + 16 * 1024 * 1024) {
    throw new Error('There isn’t enough free disk space to do this safely.');
  }

  // Before the locks and closed after them: closing any handle on the file
  // would let go of SQLite's locks on it.
  const original = openSync(path, 'r+');
  const copy = `${path}.converting-${process.pid}`;
  let sqlite: Sqlite.Database | undefined;
  try {
    sqlite = open(path);
    if (from) applyKey(sqlite, from);
    sqlite.pragma('busy_timeout = 3000');
    try {
      // Leaving WAL needs the file to itself, which is the test for other users.
      if (sqlite.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') {
        throw new DatabaseInUseError();
      }
      sqlite.exec('BEGIN EXCLUSIVE');
    } catch (err) {
      if (String((err as { code?: string }).code).startsWith('SQLITE_BUSY')) {
        throw new DatabaseInUseError();
      }
      throw err;
    }

    copyFrom(original, copy);
    convertCopy(copy, from, to);
    for (const s of ['-wal', '-shm', '-journal']) rmSync(copy + s, { force: true });
    sync(copy);
    renameSync(copy, path);
    sync(dirname(path));

    // Anyone who was waiting for the old file now gets an error instead of
    // writing to a file that's gone.
    writeSync(original, Buffer.alloc(100), 0, 100, 0);
  } finally {
    rmSync(copy, { force: true });
    try {
      if (sqlite?.inTransaction) sqlite.exec('ROLLBACK');
    } catch {
      /* it's the old file */
    }
    sqlite?.close();
    closeSync(original);
    forgetKnownKey(path);
  }
}

function copyFrom(fd: number, to: string): void {
  const out = openSync(to, 'wx', 0o600);
  try {
    const buf = Buffer.alloc(4 * 1024 * 1024);
    for (let at = 0; ;) {
      const n = readSync(fd, buf, 0, buf.length, at);
      if (n === 0) break;
      for (let done = 0; done < n;) done += writeSync(out, buf, done, n - done);
      at += n;
    }
  } finally {
    closeSync(out);
  }
}

function sync(path: string): void {
  try {
    const fd = openSync(path, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* some file systems can't sync a folder */
  }
}
