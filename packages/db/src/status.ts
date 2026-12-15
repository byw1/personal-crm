import { statSync } from 'node:fs';
import type { Database } from './client.js';
import { EXPECTED_MIGRATION_COUNT } from './migrations-meta.js';

export interface UpgradeStatus {
  /** Migrations this build ships. */
  expected: number;
  /** Migrations applied to the database. */
  applied: number;
  /** `ok`: on this build's schema; `behind`: migrate didn't run; `ahead`: a newer release upgraded it. */
  state: 'ok' | 'behind' | 'ahead';
  /** Size of the database file in bytes (null for an in-memory database). */
  sizeBytes: number | null;
  /** The last upgrade run, as written by upgrade.ts. */
  last: {
    fromVersion: string | null;
    toVersion: string;
    ok: boolean | null;
    error: string | null;
    finishedAt: string | null;
  } | null;
}

/** Where the database stands against this build, for /api/health and Settings. */
export function upgradeStatus(db: Database): UpgradeStatus {
  const sqlite = db.$client;
  const has = (name: string) =>
    !!sqlite.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(name);

  const applied = has('__drizzle_migrations')
    ? (sqlite.prepare('select count(*) as n from __drizzle_migrations').get() as { n: number }).n
    : 0;

  let last: UpgradeStatus['last'] = null;
  if (has('__crm_upgrades')) {
    const row = sqlite
      .prepare(
        'select from_version, to_version, ok, error, finished_at from __crm_upgrades order by id desc limit 1',
      )
      .get() as
      | {
          from_version: string | null;
          to_version: string;
          ok: number | null;
          error: string | null;
          finished_at: number | null;
        }
      | undefined;
    if (row) {
      last = {
        fromVersion: row.from_version,
        toVersion: row.to_version,
        ok: row.ok === null ? null : row.ok === 1,
        error: row.error,
        finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
      };
    }
  }

  let sizeBytes: number | null = null;
  if (!sqlite.memory) {
    try {
      sizeBytes = statSync(sqlite.name).size;
    } catch {
      /* unknown */
    }
  }

  const expected = EXPECTED_MIGRATION_COUNT;
  const state = applied === expected ? 'ok' : applied < expected ? 'behind' : 'ahead';
  return { expected, applied, state, sizeBytes, last };
}
