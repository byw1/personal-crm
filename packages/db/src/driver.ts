import Sqlite from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { databaseKeyHex, isEncryptedDatabase, storedKeys, type FoundKey } from './database-key.js';

/**
 * Opening SQLite files, encrypted or not. `better-sqlite3` here is
 * better-sqlite3-multiple-ciphers: the same driver built with encryption, and
 * the same thing until a key is given.
 *
 * Encrypted files are standard SQLCipher 4 (AES-256, every page
 * authenticated), so other tools can open them too: docs/security.md.
 */

/**
 * better-sqlite3 finds its compiled addon by walking up from the calling
 * file's path, which breaks once Next.js has rewritten that path. Point it at
 * the addon directly when we can find it.
 */
export function nativeBinding(): string | undefined {
  try {
    const pkg = createRequire(import.meta.url).resolve('better-sqlite3/package.json');
    const file = join(dirname(pkg), 'build', 'Release', 'better_sqlite3.node');
    return existsSync(file) ? file : undefined;
  } catch {
    return undefined;
  }
}

export class DatabaseLockedError extends Error {
  constructor(
    readonly reason: 'no-key' | 'wrong-key',
    path: string,
  ) {
    super(
      reason === 'no-key'
        ? `The database is encrypted and this machine doesn’t have its key (${path}).`
        : `The key on this machine doesn’t open the database (${path}).`,
    );
    this.name = 'DatabaseLockedError';
  }
}

const selectCipher = (sqlite: Sqlite.Database) => {
  sqlite.pragma(`cipher = 'sqlcipher'`);
  sqlite.pragma('legacy = 4');
};

/** Unlock a connection that was just opened. The key isn't checked until the first read. */
export function applyKey(sqlite: Sqlite.Database, recoveryKey: string): void {
  selectCipher(sqlite);
  sqlite.pragma(`key = "x'${databaseKeyHex(recoveryKey)}'"`);
}

/**
 * Encrypt the open database in place, or decrypt it with null. Needs a
 * rollback journal, not WAL. Only used on copies: see encryption.ts.
 */
export function rekey(sqlite: Sqlite.Database, recoveryKey: string | null): void {
  if (recoveryKey === null) {
    sqlite.pragma(`rekey = ''`);
    return;
  }
  selectCipher(sqlite);
  sqlite.pragma(`rekey = "x'${databaseKeyHex(recoveryKey)}'"`);
}

// What opened each file (null: no key needed), so the Keychain is asked once
// per process. It also keeps us from reading a live file's header again: when
// a process closes any handle on a file, POSIX drops the locks SQLite holds on
// it, and another process could then take the file for its own.
const g = globalThis as typeof globalThis & { __crmKeys?: Map<string, FoundKey | null> };
const known = () => (g.__crmKeys ??= new Map());

/** Look again next time: the file is about to be replaced. */
export const forgetKnownKey = (path: string) => void known().delete(path);

/** Does this key open the file? */
export function keyOpens(path: string, recoveryKey: string): boolean {
  let sqlite: Sqlite.Database | undefined;
  try {
    sqlite = new Sqlite(path, { fileMustExist: true, nativeBinding: nativeBinding() });
    applyKey(sqlite, recoveryKey);
    sqlite.prepare('select count(*) from sqlite_master').get();
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === 'SQLITE_NOTADB') return false;
    throw err;
  } finally {
    sqlite?.close();
  }
}

/** The key for an encrypted file, or null when the file isn't encrypted. */
export function keyFor(path: string): FoundKey | null {
  if (path === ':memory:') return null;
  const cached = known().get(path);
  if (cached !== undefined) return cached;
  if (!isEncryptedDatabase(path)) {
    known().set(path, null);
    return null;
  }
  const keys = storedKeys(path);
  const found = keys.find((k) => keyOpens(path, k.recoveryKey));
  if (!found) throw new DatabaseLockedError(keys.length ? 'wrong-key' : 'no-key', path);
  known().set(path, found);
  return found;
}

/** Open a database file, unlocking it with this machine's key when it's encrypted. */
export function openFile(path: string, options: Sqlite.Options = {}): Sqlite.Database {
  const key = keyFor(path);
  const sqlite = new Sqlite(path, { ...options, nativeBinding: nativeBinding() });
  try {
    if (key) applyKey(sqlite, key.recoveryKey);
    return sqlite;
  } catch (err) {
    sqlite.close();
    throw err;
  }
}

/** Open the bytes of a plain database, in memory. */
export function openBytes(bytes: Buffer): Sqlite.Database {
  // Bytes 18 and 19 say "WAL", which an in-memory copy can't have.
  if (bytes.length > 19) bytes[18] = bytes[19] = 1;
  return new Sqlite(bytes, { nativeBinding: nativeBinding() });
}
