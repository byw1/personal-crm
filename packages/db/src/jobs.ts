import { and, asc, eq, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { jobs } from './schema/index.js';

/**
 * A small job queue in the database, so there is no Redis to run. The app
 * process polls `claimJob`; SQLite's write lock makes claiming atomic.
 */

export interface ClaimedJob {
  id: string;
  kind: string;
  payload: unknown;
  attempts: number;
}

export function enqueueJob(
  db: Database,
  kind: string,
  payload: unknown = null,
  opts: { runAt?: Date; dedupeKey?: string; maxAttempts?: number } = {},
): string | null {
  const row = db
    .insert(jobs)
    .values({
      kind,
      payload,
      runAt: opts.runAt ?? new Date(),
      dedupeKey: opts.dedupeKey,
      maxAttempts: opts.maxAttempts ?? 5,
    })
    .onConflictDoNothing({ target: jobs.dedupeKey })
    .returning({ id: jobs.id })
    .get();
  return row?.id ?? null;
}

/** Take the next due job (optionally of the given kinds) and lock it for `lockMs`. */
export function claimJob(
  db: Database,
  opts: { kinds?: string[]; lockMs?: number; now?: Date } = {},
): ClaimedJob | null {
  const now = opts.now ?? new Date();
  const lockedUntil = new Date(now.getTime() + (opts.lockMs ?? 5 * 60_000));
  return db.transaction(
    (tx) => {
      const kindFilter = opts.kinds?.length
        ? sql`${jobs.kind} in (${sql.join(
            opts.kinds.map((k) => sql`${k}`),
            sql`, `,
          )})`
        : undefined;
      const next = tx
        .select()
        .from(jobs)
        .where(
          and(
            isNull(jobs.doneAt),
            lte(jobs.runAt, now),
            or(isNull(jobs.lockedUntil), lt(jobs.lockedUntil, now)),
            lt(jobs.attempts, jobs.maxAttempts),
            kindFilter,
          ),
        )
        .orderBy(asc(jobs.runAt))
        .limit(1)
        .get();
      if (!next) return null;
      tx.update(jobs)
        .set({ lockedUntil, attempts: next.attempts + 1 })
        .where(eq(jobs.id, next.id))
        .run();
      return { id: next.id, kind: next.kind, payload: next.payload, attempts: next.attempts + 1 };
    },
    { behavior: 'immediate' },
  );
}

export function completeJob(db: Database, id: string): void {
  db.update(jobs)
    .set({ doneAt: new Date(), lockedUntil: null, lastError: null })
    .where(eq(jobs.id, id))
    .run();
}

/** Record a failure and retry later with backoff (1m, 4m, 9m…), until `max_attempts`. */
export function failJob(db: Database, id: string, error: string, attempts: number): void {
  const retryAt = new Date(Date.now() + attempts * attempts * 60_000);
  db.update(jobs)
    .set({ lastError: error.slice(0, 2000), lockedUntil: null, runAt: retryAt })
    .where(eq(jobs.id, id))
    .run();
}
