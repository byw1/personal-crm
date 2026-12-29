import type Sqlite from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as schema from './schema/index.js';
import { databasePath } from './paths.js';
import { forgetKnownKey, openFile } from './driver.js';
import { releasePages } from './pages.js';

export { nativeBinding } from './driver.js';

export type Database = BetterSQLite3Database<typeof schema> & { $client: Sqlite.Database };

/**
 * One connection per process, kept on globalThis: Next.js can load this
 * module more than once (instrumentation, route chunks), and a restore must
 * close and reopen the one connection everybody uses.
 */
const g = globalThis as typeof globalThis & {
  __crmDb?: Database;
  __crmDbWatchers?: Set<() => void>;
};

/**
 * Open a SQLite file with the settings the app relies on:
 *
 * - WAL, so reads never wait for a write and a crash can't corrupt the file.
 * - `foreign_keys`, which SQLite leaves off unless asked.
 * - a busy timeout, so the web server and a migration or backup running at the
 *   same moment wait for each other instead of failing.
 *
 * An encrypted file is unlocked with this machine's key (database-key.ts).
 */
export function openSqlite(path: string): Sqlite.Database {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = openFile(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 10000');
  return sqlite;
}

/**
 * A read-only connection to an existing database file, for watchers that
 * only look (live sync's change check). Never changes journal settings.
 */
export function openSqliteReadonly(path: string): Sqlite.Database {
  return openFile(path, { readonly: true, fileMustExist: true });
}

/** Wrap an open SQLite connection in the typed Drizzle client. */
export function createDb(sqlite: Sqlite.Database): Database {
  const db = drizzle(sqlite, { schema, casing: 'snake_case' }) as Database;
  // Take the write lock when a transaction starts, not at its first write. The
  // web server and the jobs process both write: one that has already read when
  // the other commits can't go on to write, and SQLite refuses it at once
  // (SQLITE_BUSY_SNAPSHOT) instead of waiting for the busy timeout.
  const transaction = db.transaction.bind(db);
  db.transaction = (fn, config) => transaction(fn, { behavior: 'immediate', ...config });
  return db;
}

/** The process-wide Drizzle client, opened on first use. */
export function getDb(path = databasePath()): Database {
  if (g.__crmDb) return g.__crmDb;
  g.__crmDb = createDb(openSqlite(path));
  return g.__crmDb;
}

/**
 * Close this process's connections: the shared one, and any extra ones whose
 * owners asked to be told (live sync's watcher). They reopen when next used.
 */
export function closeDb(): void {
  for (const close of g.__crmDbWatchers ?? []) close();
  const sqlite = g.__crmDb?.$client;
  g.__crmDb = undefined;
  if (!sqlite) return;
  sqlite.close();
  releaseFile(sqlite.name);
}

/** After the last connection to a file is closed: forget what we knew about it. */
export function releaseFile(path: string): void {
  forgetKnownKey(path);
  releasePages(path);
}

/** Have `close` called whenever the database file is about to be replaced. */
export function onCloseDb(close: () => void): void {
  (g.__crmDbWatchers ??= new Set()).add(close);
}

export { schema };
