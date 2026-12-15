import Sqlite from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as schema from './schema/index.js';
import { databasePath } from './paths.js';

export type Database = BetterSQLite3Database<typeof schema> & { $client: Sqlite.Database };

let dbInstance: Database | undefined;

/**
 * better-sqlite3 finds its compiled addon by walking up from the calling
 * file's path, which breaks once Next.js has rewritten that path. Point it at
 * the addon directly when we can find it.
 */
function nativeBinding(): string | undefined {
  try {
    const pkg = createRequire(import.meta.url).resolve('better-sqlite3/package.json');
    const file = join(dirname(pkg), 'build', 'Release', 'better_sqlite3.node');
    return existsSync(file) ? file : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Open a SQLite file with the settings the app relies on:
 *
 * - WAL, so reads never wait for a write and a crash can't corrupt the file.
 * - `foreign_keys`, which SQLite leaves off unless asked.
 * - a busy timeout, so the web server and a migration or backup running at the
 *   same moment wait for each other instead of failing.
 */
export function openSqlite(path: string): Sqlite.Database {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Sqlite(path, { nativeBinding: nativeBinding() });
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 10000');
  return sqlite;
}

/** Wrap an open SQLite connection in the typed Drizzle client. */
export function createDb(sqlite: Sqlite.Database): Database {
  return drizzle(sqlite, { schema, casing: 'snake_case' }) as Database;
}

/** The process-wide Drizzle client, opened on first use. */
export function getDb(path = databasePath()): Database {
  if (dbInstance) return dbInstance;
  dbInstance = createDb(openSqlite(path));
  return dbInstance;
}

export function closeDb(): void {
  dbInstance?.$client.close();
  dbInstance = undefined;
}

export { schema };
