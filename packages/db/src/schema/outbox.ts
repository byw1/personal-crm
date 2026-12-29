import { sqliteTable, text, index } from 'drizzle-orm/sqlite-core';
import { genId, instant, timestamps } from './_helpers.js';
import { people, touches } from './people.js';

/**
 * Texts written in the CRM and sent from it: through Messages on the Mac
 * app's machine, or handed to the phone's own Messages app. Nothing goes out
 * without a tap on Send, which moves a row from `draft` to `queued`; the Mac
 * app only picks up `queued` rows once `send_after` (a short Undo window) has
 * passed, claims each one (`sending`) and reports back (`sent` / `failed`).
 * A row is never retried on its own: a failed text waits for you.
 */
export const outbox = sqliteTable(
  'outbox',
  {
    id: text('id').primaryKey().$defaultFn(genId('obx')),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    /** Phone number or iMessage email, as typed on the person. */
    to: text('to').notNull(),
    body: text('body').notNull(),
    status: text('status', {
      enum: ['draft', 'queued', 'sending', 'sent', 'failed', 'cancelled'],
    })
      .notNull()
      .default('draft'),
    /** Where it was written: the send screen, the week plan, a notification, or Claude over MCP. */
    source: text('source', { enum: ['send', 'plan', 'notification', 'person', 'claude'] })
      .notNull()
      .default('send'),
    /** `YYYY-MM-DD`: the day the week plan put it on. */
    planDay: text('plan_day'),
    /** How it goes out: through the Mac app, or opened on this phone (`device`). */
    via: text('via', { enum: ['mac', 'device'] }),
    sendAfter: instant('send_after'),
    claimedAt: instant('claimed_at'),
    sentAt: instant('sent_at'),
    error: text('error'),
    /** The touch logged when it went out. */
    touchId: text('touch_id').references(() => touches.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('outbox_status_idx').on(t.status, t.sendAfter),
    index('outbox_person_idx').on(t.personId),
    index('outbox_touch_idx').on(t.touchId),
  ],
);

export type OutboxRow = typeof outbox.$inferSelect;
