import type Sqlite from 'better-sqlite3';
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator';
import { join } from 'node:path';
import { BRAND } from '@crm/brand';
import { APP_VERSION } from './version.js';
import { openSqlite } from './client.js';
import { backupFileName, backupTo, pruneBackups } from './backup.js';

/**
 * Bringing a database up to this build's schema, safely, from any older
 * version — including one several releases back.
 *
 * What makes a version jump safe:
 *
 * 1. **Every pending migration, in order.** Migrations ship with the app and
 *    are never deleted, so a database on v0.1 that jumps to v0.9 runs every
 *    migration in between, exactly as if it had taken each release.
 * 2. **All or nothing.** The whole batch runs in one transaction, and SQLite
 *    DDL is transactional, so a failure part way leaves the database exactly
 *    as it was. The old app keeps working.
 * 3. **A backup first.** SQLite's online backup API copies the file to the
 *    backup folder before anything changes. No external tools needed.
 * 4. **One migrator at a time.** The batch runs under `BEGIN IMMEDIATE`, which
 *    holds SQLite's write lock, so two processes starting together take turns.
 * 5. **No silent downgrades.** If the database was already upgraded by a
 *    newer release, an older build refuses to start rather than run against a
 *    schema it doesn't understand.
 *
 * Bookkeeping is Drizzle's own `__drizzle_migrations` table (so drizzle-kit
 * stays compatible) plus `__crm_upgrades`, a history of runs that Settings
 * and `/api/health` show.
 */

export interface UpgradeOptions {
  /** The SQLite file. Created if missing. */
  databasePath: string;
  migrationsFolder: string;
  /** Folder for pre-upgrade backups. `null`: no backup (rollback still applies). */
  backupDir?: string | null;
  /** How many pre-upgrade backups to keep. Default 5. */
  keepBackups?: number;
  /** Run an older build against a newer database anyway. */
  allowDowngrade?: boolean;
  log?: (line: string) => void;
}

export type UpgradeResult =
  | {
      status: 'up-to-date' | 'upgraded';
      fromMigrations: number;
      toMigrations: number;
      fromVersion: string | null;
      backupPath: string | null;
    }
  | {
      status: 'database-newer';
      fromMigrations: number;
      toMigrations: number;
      fromVersion: string | null;
      message: string;
    };

export class UpgradeError extends Error {
  constructor(
    message: string,
    readonly backupPath: string | null,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'UpgradeError';
  }
}

interface AppliedRow {
  hash: string;
  created_at: number | string | null;
}

export async function upgradeDatabase(opts: UpgradeOptions): Promise<UpgradeResult> {
  const sqlite = openSqlite(opts.databasePath);
  try {
    return await upgradeOpen(sqlite, opts);
  } finally {
    sqlite.close();
  }
}

/** The same, on a connection the caller owns (tests, an in-memory database). */
export async function upgradeOpen(
  sqlite: Sqlite.Database,
  opts: Omit<UpgradeOptions, 'databasePath'>,
): Promise<UpgradeResult> {
  const log = opts.log ?? ((line: string) => console.log(`[migrate] ${line}`));
  const migrations = readMigrationFiles({ migrationsFolder: opts.migrationsFolder });
  const toMigrations = migrations.length;
  const lastShipped = migrations.at(-1)?.folderMillis ?? 0;

  ensureBookkeeping(sqlite);
  const applied = readApplied(sqlite);
  const fromMigrations = applied.length;
  const fromVersion = lastVersion(sqlite);
  const lastApplied = maxCreatedAt(applied);

  // Applied by a newer build: this one doesn't know those changes.
  if (lastApplied > lastShipped) {
    const message =
      `This database was updated by a newer ${BRAND.name}${fromVersion ? ` (${fromVersion})` : ''} ` +
      `than this one (${APP_VERSION}). Install that version or newer. Running an older ` +
      `version against a newer database can lose data, so ${BRAND.name} will not start. ` +
      `(To go back on purpose, restore the backup taken before the upgrade.)`;
    if (!opts.allowDowngrade) {
      return { status: 'database-newer', fromMigrations, toMigrations, fromVersion, message };
    }
    log(`warning: ${message} Continuing because CRM_ALLOW_DOWNGRADE is set.`);
    return { status: 'up-to-date', fromMigrations, toMigrations, fromVersion, backupPath: null };
  }

  // A shipped migration that was edited after it ran somewhere. It won't be
  // re-run, so the edit never reaches this database: say so.
  const shippedByTime = new Map(migrations.map((m) => [m.folderMillis, m.hash]));
  for (const row of applied) {
    const hash = shippedByTime.get(Number(row.created_at));
    if (hash && hash !== row.hash) {
      log(`warning: migration ${row.created_at} changed after it was applied here`);
    }
  }

  const pendingNow = migrations.filter((m) => m.folderMillis > lastApplied);
  if (pendingNow.length === 0) {
    log(`database is up to date (${fromMigrations} migrations, ${BRAND.name} ${APP_VERSION})`);
    recordVersionSeen(sqlite, fromVersion, fromMigrations);
    return { status: 'up-to-date', fromMigrations, toMigrations, fromVersion, backupPath: null };
  }

  log(
    `upgrading database: ${pendingNow.length} pending migration${pendingNow.length === 1 ? '' : 's'} ` +
      `(${fromVersion ?? (fromMigrations ? 'an earlier version' : 'new database')} → ${APP_VERSION})`,
  );

  // Back up anything worth backing up. A brand-new database has nothing.
  let backupPath: string | null = null;
  if (fromMigrations > 0 && opts.backupDir) {
    try {
      const file = join(
        opts.backupDir,
        backupFileName(`${fromVersion ?? 'before'}-to-${APP_VERSION}`),
      );
      backupPath = await backupTo(sqlite, file);
      log(`backup written to ${backupPath}`);
    } catch (err) {
      throw new UpgradeError(
        `Couldn't back up the database before upgrading, so nothing was changed: ${(err as Error).message}. ` +
          `Fix the backup folder (CRM_BACKUP_DIR) and start again.`,
        null,
        err,
      );
    }
  } else if (fromMigrations > 0) {
    log('no backup folder: skipping the backup (a failed upgrade still rolls back)');
  }

  const id = startHistory(sqlite, fromVersion, fromMigrations, toMigrations, backupPath);
  let ran: number;
  try {
    ran = applyPending(sqlite, migrations);
  } catch (err) {
    const reason = (err as Error)?.message ?? String(err);
    try {
      finishHistory(sqlite, id, false, reason);
    } catch {
      /* the history row is a nicety */
    }
    throw new UpgradeError(
      `The database upgrade failed and was rolled back, so the database is unchanged ` +
        `and still on ${fromVersion ?? 'its previous version'}. Reason: ${reason}` +
        (backupPath ? ` A backup from just before is at ${backupPath}.` : ''),
      backupPath,
      err,
    );
  }
  finishHistory(sqlite, id, true, null);
  log(
    ran === 0
      ? 'another process finished the upgrade first'
      : `database upgraded to ${BRAND.name} ${APP_VERSION} (${toMigrations} migrations)`,
  );
  if (backupPath && opts.backupDir) pruneBackups(opts.backupDir, opts.keepBackups ?? 5, '-to-');
  return { status: 'upgraded', fromMigrations, toMigrations, fromVersion, backupPath };
}

/**
 * Apply what is still pending, under SQLite's write lock, in one transaction.
 *
 * Foreign keys are switched off for the batch, as SQLite's docs prescribe for
 * schema changes (drizzle-kit rebuilds tables to alter them), then checked
 * before commit, so a migration can't leave a dangling reference behind.
 */
function applyPending(sqlite: Sqlite.Database, migrations: MigrationMeta[]): number {
  sqlite.pragma('foreign_keys = OFF');
  try {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      // Re-read under the lock: another process may have just done this.
      const lastApplied = maxCreatedAt(readApplied(sqlite));
      const pending = migrations.filter((m) => m.folderMillis > lastApplied);
      const record = sqlite.prepare(
        'insert into __drizzle_migrations (hash, created_at) values (?, ?)',
      );
      for (const m of pending) {
        for (const statement of m.sql) {
          if (statement.trim()) sqlite.exec(statement);
        }
        record.run(m.hash, m.folderMillis);
      }
      const broken = sqlite.pragma('foreign_key_check') as { table: string; parent: string }[];
      if (broken.length > 0) {
        const first = broken[0]!;
        throw new Error(
          `${broken.length} row(s) would point at missing rows (first: ${first.table} → ${first.parent})`,
        );
      }
      sqlite.exec('COMMIT');
      return pending.length;
    } catch (err) {
      if (sqlite.inTransaction) sqlite.exec('ROLLBACK');
      throw err;
    }
  } finally {
    sqlite.pragma('foreign_keys = ON');
  }
}

// ─── Bookkeeping ──────────────────────────────────────────────────────────────

/**
 * Created here rather than in a migration, so they exist before the first
 * migration runs and every version, old or new, can read and write them.
 * `__drizzle_migrations` matches Drizzle's own SQLite migrator.
 */
function ensureBookkeeping(sqlite: Sqlite.Database) {
  sqlite.exec(`
    create table if not exists __drizzle_migrations (
      id integer primary key autoincrement,
      hash text not null,
      created_at numeric
    );
    create table if not exists __crm_upgrades (
      id integer primary key autoincrement,
      from_version text,
      to_version text not null,
      from_migrations integer not null,
      to_migrations integer not null,
      backup_path text,
      started_at integer not null,
      finished_at integer,
      ok integer,
      error text
    );`);
}

function readApplied(sqlite: Sqlite.Database): AppliedRow[] {
  return sqlite
    .prepare('select hash, created_at from __drizzle_migrations order by created_at')
    .all() as AppliedRow[];
}

const maxCreatedAt = (rows: AppliedRow[]) =>
  rows.reduce((m, r) => Math.max(m, Number(r.created_at ?? 0)), 0);

function lastVersion(sqlite: Sqlite.Database): string | null {
  const row = sqlite
    .prepare('select to_version from __crm_upgrades where ok = 1 order by id desc limit 1')
    .get() as { to_version: string } | undefined;
  return row?.to_version ?? null;
}

/** First start of a release with no schema changes still counts as an upgrade. */
function recordVersionSeen(sqlite: Sqlite.Database, fromVersion: string | null, n: number) {
  if (fromVersion === APP_VERSION) return;
  const now = Date.now();
  sqlite
    .prepare(
      `insert into __crm_upgrades (from_version, to_version, from_migrations, to_migrations, started_at, finished_at, ok)
       values (?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(fromVersion, APP_VERSION, n, n, now, now);
}

function startHistory(
  sqlite: Sqlite.Database,
  fromVersion: string | null,
  fromMigrations: number,
  toMigrations: number,
  backupPath: string | null,
): number {
  const res = sqlite
    .prepare(
      `insert into __crm_upgrades (from_version, to_version, from_migrations, to_migrations, backup_path, started_at)
       values (?, ?, ?, ?, ?, ?)`,
    )
    .run(fromVersion, APP_VERSION, fromMigrations, toMigrations, backupPath, Date.now());
  return Number(res.lastInsertRowid);
}

function finishHistory(sqlite: Sqlite.Database, id: number, ok: boolean, error: string | null) {
  sqlite
    .prepare('update __crm_upgrades set finished_at = ?, ok = ?, error = ? where id = ?')
    .run(Date.now(), ok ? 1 : 0, error, id);
}
