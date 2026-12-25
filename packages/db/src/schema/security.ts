import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { genId, instant, nowMs } from './_helpers.js';
import { users } from './system.js';

/**
 * One-time codes that set a new password when the old one is forgotten
 * (docs/security.md). Only the SHA-256 of a code is stored.
 *
 * - `saved`: the ten printed from Settings → Sign-in; no expiry
 * - `email`: sent to the digest address on request; 15 minutes
 * - `machine`: made on the server itself (Mac app or a command); 15 minutes
 */
export const recoveryCodes = sqliteTable(
  'recovery_codes',
  {
    id: text('id').primaryKey().$defaultFn(genId('rec')),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['saved', 'email', 'machine'] }).notNull(),
    codeHash: text('code_hash').notNull().unique(),
    expiresAt: instant('expires_at'),
    usedAt: instant('used_at'),
    createdAt: instant('created_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
  },
  (t) => [index('recovery_codes_user_idx').on(t.userId, t.kind)],
);

/**
 * Browsers that have signed in before, known by a long-lived cookie of their
 * own that signing out leaves in place. A sign-in from one that isn't here is
 * a new device and raises an alert. The id is the cookie's SHA-256.
 */
export const knownDevices = sqliteTable(
  'known_devices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userAgent: text('user_agent'),
    createdAt: instant('created_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
    lastSeenAt: instant('last_seen_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
  },
  (t) => [index('known_devices_user_idx').on(t.userId)],
);

/**
 * The security log: sign-ins, password changes, key use, exports. Repeats of
 * a noisy kind (a key in use, wrong passwords) share a row, with `count` and
 * `last_at` moving on. Kept a year. Ids are plain text, not foreign keys, so
 * the log outlives the key or session it's about.
 */
export const securityEvents = sqliteTable(
  'security_events',
  {
    id: text('id').primaryKey().$defaultFn(genId('sec')),
    /** See SECURITY_KINDS in apps/web/src/server/model/security-log.ts. */
    kind: text('kind').notNull(),
    /** What it was about: a key's name, an export's format, a passkey's name. */
    detail: text('detail'),
    address: text('address'),
    userAgent: text('user_agent'),
    keyId: text('key_id'),
    /** The session a sign-in made, so "that wasn't me" can end it. */
    sessionId: text('session_id'),
    /** Asks "was this you?" on Today until answered. */
    needsReview: integer('needs_review', { mode: 'boolean' }).notNull().default(false),
    count: integer('count').notNull().default(1),
    createdAt: instant('created_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
    lastAt: instant('last_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index('security_events_last_idx').on(t.lastAt),
    index('security_events_key_idx').on(t.keyId),
  ],
);

export type SecurityEventRow = typeof securityEvents.$inferSelect;
