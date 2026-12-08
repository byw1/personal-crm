import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { EXPECTED_MIGRATION_COUNT } from './migrations-meta.js';

export interface UpgradeStatus {
  /** Migrations this build ships. */
  expected: number;
  /** Migrations applied to the database. */
  applied: number;
  /** `ok`: on this build's schema; `behind`: migrate didn't run; `ahead`: a newer release upgraded it. */
  state: 'ok' | 'behind' | 'ahead';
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
export async function upgradeStatus(db: Database): Promise<UpgradeStatus> {
  const exists = await db.execute<{ migrations: boolean; upgrades: boolean }>(sql`
    select
      to_regclass('drizzle.__drizzle_migrations') is not null as migrations,
      to_regclass('drizzle.crm_upgrades') is not null as upgrades`);
  const flags = exists.rows[0];

  let applied = 0;
  if (flags?.migrations) {
    const r = await db.execute<{ n: string }>(
      sql`select count(*)::text as n from drizzle.__drizzle_migrations`,
    );
    applied = Number(r.rows[0]?.n ?? 0);
  }

  let last: UpgradeStatus['last'] = null;
  if (flags?.upgrades) {
    const r = await db.execute<{
      from_version: string | null;
      to_version: string;
      ok: boolean | null;
      error: string | null;
      finished_at: Date | string | null;
    }>(sql`select from_version, to_version, ok, error, finished_at
           from drizzle.crm_upgrades order by id desc limit 1`);
    const row = r.rows[0];
    if (row) {
      last = {
        fromVersion: row.from_version,
        toVersion: row.to_version,
        ok: row.ok,
        error: row.error,
        finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
      };
    }
  }

  const expected = EXPECTED_MIGRATION_COUNT;
  const state = applied === expected ? 'ok' : applied < expected ? 'behind' : 'ahead';
  return { expected, applied, state, last };
}
