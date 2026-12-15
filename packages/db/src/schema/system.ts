import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { genId, instant, nowMs, timestamps } from './_helpers.js';

/**
 * Instance-wide settings as key → JSON. Holds the generated app secret and,
 * later, everything configured in Settings instead of environment variables.
 */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>(),
  updatedAt: instant('updated_at')
    .notNull()
    .default(nowMs)
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
});

/**
 * People who can sign in. v1 is single-owner: the first account, created on
 * the setup screen, is the owner, and setup closes once it exists.
 */
export const users = sqliteTable('users', {
  id: text('id').primaryKey().$defaultFn(genId('usr')),
  email: text('email').notNull().unique(),
  name: text('name'),
  /** `scrypt$<N>$<r>$<p>$<salt b64>$<hash b64>`; see packages/core/src/password.ts. */
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['owner', 'member'] })
    .notNull()
    .default('member'),
  ...timestamps,
});

/**
 * Signed-in browsers. The cookie holds a random token; only its SHA-256 is
 * stored, so a database leak does not hand out sessions.
 */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: instant('expires_at').notNull(),
    lastSeenAt: instant('last_seen_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
    userAgent: text('user_agent'),
    createdAt: instant('created_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/**
 * Background work, kept in the database (no Redis): reminder digests, nightly
 * backups, imports. A runner claims due rows by setting `locked_until`, so a
 * crashed run is picked up again once the lock lapses. See src/jobs.ts.
 */
export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey().$defaultFn(genId('job')),
    kind: text('kind').notNull(),
    payload: text('payload', { mode: 'json' }).$type<unknown>(),
    /** Unique key for jobs that must exist once (e.g. `backup:nightly`). */
    dedupeKey: text('dedupe_key').unique(),
    runAt: instant('run_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lockedUntil: instant('locked_until'),
    lastError: text('last_error'),
    doneAt: instant('done_at'),
    ...timestamps,
  },
  (t) => [index('jobs_due_idx').on(t.doneAt, t.runAt)],
);
