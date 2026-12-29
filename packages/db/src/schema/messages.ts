import { sqliteTable, text, integer, index, primaryKey } from 'drizzle-orm/sqlite-core';
import { instant, timestamps } from './_helpers.js';
import { people, touches } from './people.js';

/**
 * What the Mac app reads from Messages and the call history (see
 * docs/messages-and-calls.md). Only counts, times and the last incoming
 * message's first line are kept; message text is never stored here.
 *
 * A `handle` is a normalized phone or email, written like contact keys:
 * `phone:5125550100` (last 10 digits) or `email:sam@example.com`.
 */

/**
 * Per handle, per day (in the Mac's time zone), per channel: messages each
 * way and call seconds. The Mac sends whole days, so a sync that runs twice
 * writes the same numbers. Feeds circle suggestions and auto-logged touches.
 */
export const commDays = sqliteTable(
  'comm_days',
  {
    handle: text('handle').notNull(),
    /** `YYYY-MM-DD`. */
    day: text('day').notNull(),
    channel: text('channel', { enum: ['message', 'call'] }).notNull(),
    inbound: integer('inbound').notNull().default(0),
    outbound: integer('outbound').notNull().default(0),
    /** Talk time, for calls. */
    seconds: integer('seconds').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.handle, t.day, t.channel] }),
    index('comm_days_day_idx').on(t.day),
  ],
);

/**
 * The latest one-to-one exchange with a handle, for "Waiting on you": they
 * wrote or called last and you haven't answered.
 */
export const commThreads = sqliteTable(
  'comm_threads',
  {
    handle: text('handle').primaryKey(),
    lastInAt: instant('last_in_at'),
    lastOutAt: instant('last_out_at'),
    lastInKind: text('last_in_kind', { enum: ['message', 'missed_call'] }),
    /** The first line of their last message, cut short. */
    lastInPreview: text('last_in_preview'),
    /** "Done" in Waiting on you: anything older than this is handled. */
    dismissedAt: instant('dismissed_at'),
    ...timestamps,
  },
  (t) => [index('comm_threads_in_idx').on(t.lastInAt)],
);

/**
 * Touches this app logged by itself, so a sync that runs again updates the
 * same touch, and one you deleted stays deleted. `key` is
 * `<person id>:<day>` for texts and the call's id for calls. Imported history
 * (WhatsApp chats, another CRM's log) uses it too, so importing the same file
 * again adds nothing twice.
 */
export const autoTouches = sqliteTable(
  'auto_touches',
  {
    source: text('source', { enum: ['messages', 'calls', 'whatsapp', 'history'] }).notNull(),
    key: text('key').notNull(),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    touchId: text('touch_id').references(() => touches.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.source, t.key] }),
    index('auto_touches_touch_idx').on(t.touchId),
    index('auto_touches_person_idx').on(t.personId),
  ],
);
