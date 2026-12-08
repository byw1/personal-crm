import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, unlinkSync, existsSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { BRAND } from '@crm/brand';
import { APP_VERSION } from './version.js';

/**
 * Bringing a database up to this build's schema, safely, from any older
 * version — including one several releases back.
 *
 * What makes a version jump safe:
 *
 * 1. **Every pending migration, in order.** Migrations ship in the image and
 *    are never deleted, so a database on v0.1 that jumps to v0.9 runs every
 *    migration in between, exactly as if it had taken each release.
 * 2. **All or nothing.** Drizzle applies the whole batch in one transaction,
 *    and Postgres DDL is transactional, so a failure part way rolls the
 *    database back to the version it was on. The old app keeps working.
 * 3. **A backup first**, when there's somewhere to put it (`CRM_BACKUP_DIR`)
 *    and `pg_dump` is around. The Mac app and `docker compose` set both.
 * 4. **One migrator at a time.** A Postgres advisory lock means two
 *    containers booting together (Cloudflare, scaled Railway) take turns
 *    instead of racing.
 * 5. **No silent downgrades.** If the database was already upgraded by a
 *    newer release, an older build refuses to start rather than run against a
 *    schema it doesn't understand.
 *
 * Each run is written to `drizzle.crm_upgrades`, which the admin panel's
 * Health tab shows.
 */

/** Arbitrary, fixed: "crm" in ASCII plus a suffix. Advisory locks are per database. */
const LOCK_KEY = 0x63726d0001;

export interface UpgradeOptions {
  connectionString: string;
  migrationsFolder: string;
  /** Folder for pre-upgrade backups. Unset: no backup (rollback still applies). */
  backupDir?: string | null;
  /** `pg_dump` to use; default: CRM_PG_DUMP, then `pg_dump` on PATH. */
  pgDump?: string | null;
  /** How many backups to keep. Default 5. */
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
  created_at: string | number | null;
}

export async function upgradeDatabase(opts: UpgradeOptions): Promise<UpgradeResult> {
  const log = opts.log ?? ((line: string) => console.log(`[migrate] ${line}`));
  const migrations = readMigrationFiles({ migrationsFolder: opts.migrationsFolder });
  const toMigrations = migrations.length;
  const lastShipped = migrations[migrations.length - 1]?.folderMillis ?? 0;

  const client = new pg.Client({ connectionString: opts.connectionString });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);
    try {
      await ensureHistoryTable(client);
      const applied = await readApplied(client);
      const fromMigrations = applied.length;
      const fromVersion = await lastVersion(client);
      const lastApplied = applied.reduce((m, r) => Math.max(m, Number(r.created_at ?? 0)), 0);

      // Applied by a newer build: this one doesn't know those changes.
      if (lastApplied > lastShipped) {
        const message =
          `This database was updated by a newer ${BRAND.name}${fromVersion ? ` (${fromVersion})` : ''} ` +
          `than this one (${APP_VERSION}). Install that version or newer. Running an older ` +
          `version against a newer database can lose data, so ${BRAND.name} will not start. ` +
          `(To restore an older version on purpose, restore the backup taken before the upgrade.)`;
        if (!opts.allowDowngrade) {
          return { status: 'database-newer', fromMigrations, toMigrations, fromVersion, message };
        }
        log(`warning: ${message} Continuing because CRM_ALLOW_DOWNGRADE is set.`);
        return {
          status: 'up-to-date',
          fromMigrations,
          toMigrations,
          fromVersion,
          backupPath: null,
        };
      }

      // A shipped migration that was edited after it ran somewhere. Drizzle
      // won't re-run it, so the edit never reaches this database: say so.
      const shippedByTime = new Map(migrations.map((m) => [m.folderMillis, m.hash]));
      for (const row of applied) {
        const hash = shippedByTime.get(Number(row.created_at));
        if (hash && hash !== row.hash) {
          log(`warning: migration ${row.created_at} changed after it was applied here`);
        }
      }

      const pending = migrations.filter((m) => m.folderMillis > lastApplied).length;
      if (pending === 0) {
        log(`database is up to date (${fromMigrations} migrations, ${BRAND.name} ${APP_VERSION})`);
        await recordVersionSeen(client, fromVersion);
        return {
          status: 'up-to-date',
          fromMigrations,
          toMigrations,
          fromVersion,
          backupPath: null,
        };
      }

      log(
        `upgrading database: ${pending} pending migration${pending === 1 ? '' : 's'} ` +
          `(${fromVersion ?? (fromMigrations ? 'an earlier version' : 'new database')} → ${APP_VERSION})`,
      );

      // Back up anything worth backing up. A brand-new database has nothing.
      let backupPath: string | null = null;
      if (fromMigrations > 0 && opts.backupDir) {
        try {
          backupPath = await backup(opts, fromVersion);
          log(`backup written to ${backupPath}`);
        } catch (err) {
          throw new UpgradeError(
            `Couldn't back up the database before upgrading, so nothing was changed: ${(err as Error).message}. ` +
              `Fix the backup (or unset CRM_BACKUP_DIR to upgrade without one) and start again.`,
            null,
            err,
          );
        }
      } else if (fromMigrations > 0) {
        log('no CRM_BACKUP_DIR set: skipping the backup (a failed upgrade still rolls back)');
      }

      const id = await startHistory(client, fromVersion, fromMigrations, toMigrations, backupPath);
      try {
        await migrate(drizzle(client), { migrationsFolder: opts.migrationsFolder });
      } catch (err) {
        const reason = describePgError(err);
        await finishHistory(client, id, false, reason).catch(() => {});
        throw new UpgradeError(
          `The database upgrade failed and was rolled back, so the database is unchanged ` +
            `and still on ${fromVersion ?? 'its previous version'}. Reason: ${reason}` +
            (backupPath ? ` A backup from just before is at ${backupPath}.` : ''),
          backupPath,
          err,
        );
      }
      await finishHistory(client, id, true, null);
      log(`database upgraded to ${BRAND.name} ${APP_VERSION} (${toMigrations} migrations)`);
      if (backupPath) pruneBackups(opts.backupDir!, opts.keepBackups ?? 5);
      return { status: 'upgraded', fromMigrations, toMigrations, fromVersion, backupPath };
    } finally {
      await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    }
  } finally {
    await client.end().catch(() => {});
  }
}

// ─── Upgrade history ──────────────────────────────────────────────────────────

/**
 * Lives in the `drizzle` schema next to drizzle's own bookkeeping rather
 * than in a migration, so it exists before the first migration runs and
 * every version, old or new, can read and write it.
 */
async function ensureHistoryTable(client: pg.Client) {
  await client.query('create schema if not exists drizzle');
  await client.query(`
    create table if not exists drizzle.crm_upgrades (
      id serial primary key,
      from_version text,
      to_version text not null,
      from_migrations integer not null,
      to_migrations integer not null,
      backup_path text,
      started_at timestamptz not null default now(),
      finished_at timestamptz,
      ok boolean,
      error text
    )`);
}

async function readApplied(client: pg.Client): Promise<AppliedRow[]> {
  const exists = await client.query(
    `select 1 from information_schema.tables where table_schema = 'drizzle' and table_name = '__drizzle_migrations'`,
  );
  if (exists.rowCount === 0) return [];
  const res = await client.query<AppliedRow>(
    'select hash, created_at from drizzle.__drizzle_migrations order by created_at',
  );
  return res.rows;
}

async function lastVersion(client: pg.Client): Promise<string | null> {
  const res = await client.query<{ to_version: string }>(
    'select to_version from drizzle.crm_upgrades where ok order by id desc limit 1',
  );
  return res.rows[0]?.to_version ?? null;
}

/** First boot of a release that had no schema changes still counts as an upgrade. */
async function recordVersionSeen(client: pg.Client, fromVersion: string | null) {
  if (fromVersion === APP_VERSION) return;
  const n = (await readApplied(client)).length;
  await client.query(
    `insert into drizzle.crm_upgrades (from_version, to_version, from_migrations, to_migrations, finished_at, ok)
     values ($1, $2, $3, $3, now(), true)`,
    [fromVersion, APP_VERSION, n],
  );
}

async function startHistory(
  client: pg.Client,
  fromVersion: string | null,
  fromMigrations: number,
  toMigrations: number,
  backupPath: string | null,
): Promise<number> {
  const res = await client.query<{ id: number }>(
    `insert into drizzle.crm_upgrades (from_version, to_version, from_migrations, to_migrations, backup_path)
     values ($1, $2, $3, $4, $5) returning id`,
    [fromVersion, APP_VERSION, fromMigrations, toMigrations, backupPath],
  );
  return res.rows[0]!.id;
}

async function finishHistory(client: pg.Client, id: number, ok: boolean, error: string | null) {
  await client.query(
    'update drizzle.crm_upgrades set finished_at = now(), ok = $2, error = $3 where id = $1',
    [id, ok, error],
  );
}

function describePgError(err: unknown): string {
  const e = err as { message?: string; detail?: string; cause?: { message?: string } };
  const base = e?.cause?.message ?? e?.message ?? String(err);
  return e?.detail ? `${base} (${e.detail})` : base;
}

// ─── Backups ──────────────────────────────────────────────────────────────────

export function findPgDump(explicit?: string | null): string | null {
  const configured = explicit ?? process.env.CRM_PG_DUMP;
  if (configured) return existsSync(configured) ? configured : null;
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function backup(opts: UpgradeOptions, fromVersion: string | null): Promise<string> {
  const pgDump = findPgDump(opts.pgDump);
  if (!pgDump) throw new Error('pg_dump was not found (set CRM_PG_DUMP to its path)');
  mkdirSync(opts.backupDir!, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(
    opts.backupDir!,
    `${BRAND.slug}-${fromVersion ?? 'before'}-to-${APP_VERSION}-${stamp}.dump`,
  );
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      pgDump,
      ['--format=custom', '--no-owner', `--file=${file}`, `--dbname=${opts.connectionString}`],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += String(d)));
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(stderr.trim().slice(-400) || `pg_dump exited ${code}`)),
    );
  });
  return file;
}

function pruneBackups(dir: string, keep: number) {
  try {
    const files = readdirSync(dir)
      .filter((f) => f.startsWith(`${BRAND.slug}-`) && f.endsWith('.dump'))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(Math.max(1, keep))) unlinkSync(join(dir, f));
  } catch {
    /* pruning is best-effort */
  }
}
