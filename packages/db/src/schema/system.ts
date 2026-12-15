import { jsonb, pgTable, text, timestamp, index } from 'drizzle-orm/pg-core';
import { genId, timestamps } from './_helpers.js';

/**
 * Instance-wide settings as key → JSON. Holds the generated app secret and,
 * later, everything configured in Settings instead of environment variables.
 */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * People who can sign in. v1 is single-owner: the first account, created on
 * the setup screen, is the owner, and setup closes once it exists.
 */
export const users = pgTable('users', {
  id: text('id').primaryKey().$defaultFn(genId('usr')),
  email: text('email').notNull().unique(),
  name: text('name'),
  /** `scrypt$<N>$<r>$<p>$<salt b64>$<hash b64>`; see apps/web/src/server/password.ts. */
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
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);
