import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { genId, instant, nowMs } from './_helpers.js';

/**
 * Browsers and installed phone apps (PWA) that asked for web push. One row
 * per push endpoint; the push service tells us when one is gone (404/410)
 * and the row is deleted.
 */
export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text('id').primaryKey().$defaultFn(genId('psub')),
  endpoint: text('endpoint').notNull().unique(),
  /** The browser's keys for encrypting the payload (base64url). */
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  /** "iPhone", "Safari on Mac"…, from the user agent at sign-up. */
  label: text('label').notNull(),
  createdAt: instant('created_at')
    .notNull()
    .default(nowMs)
    .$defaultFn(() => new Date()),
  lastSentAt: instant('last_sent_at'),
  lastError: text('last_error'),
  failures: integer('failures').notNull().default(0),
});

/**
 * Everything the CRM tells you: the morning digest, reminders, birthdays.
 * Each row is delivered once per channel (web push, the Mac app, email) and
 * the `*_sent_at` columns record which have had it. `deliver_after` holds a
 * notification made during quiet hours until they end.
 */
export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey().$defaultFn(genId('ntf')),
    kind: text('kind', { enum: ['digest', 'reminder', 'date', 'meeting', 'test'] }).notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    /** Where tapping it goes, a path in the app ("/", "/people/per_…"). */
    url: text('url').notNull().default('/'),
    /** Makes each one exist once, e.g. `digest:2026-12-15`. */
    dedupeKey: text('dedupe_key').unique(),
    deliverAfter: instant('deliver_after')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
    pushSentAt: instant('push_sent_at'),
    macSentAt: instant('mac_sent_at'),
    emailSentAt: instant('email_sent_at'),
    createdAt: instant('created_at')
      .notNull()
      .default(nowMs)
      .$defaultFn(() => new Date()),
  },
  (t) => [index('notifications_deliver_idx').on(t.deliverAfter)],
);

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
