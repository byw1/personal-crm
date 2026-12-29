import { sqliteTable, text, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { genId, instant, timestamps } from './_helpers.js';
import { people, reminders } from './people.js';

/**
 * Open loops: promises found in notes and touch logs ("I'll send her the
 * deck"), waiting for you to turn them into a reminder or wave them off.
 * Found by text rules as notes come in, and by Claude when AI is on.
 *
 * - `source_kind` / `source_id`: the note or touch it came from.
 * - `key`: source id plus the normalized task, so a rescan never adds the
 *   same loop twice, and a dismissed one stays dismissed.
 * - `status`: `open` until you add the reminder (`reminded`, with
 *   `reminder_id`), mark it done (`done`) or say it isn't one (`dismissed`).
 */
export const openLoops = sqliteTable(
  'open_loops',
  {
    id: text('id').primaryKey().$defaultFn(genId('loop')),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    sourceKind: text('source_kind', { enum: ['note', 'touch'] }).notNull(),
    sourceId: text('source_id').notNull(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    quote: text('quote').notNull(),
    /** `YYYY-MM-DD` when the text says when. */
    dueOn: text('due_on'),
    foundBy: text('found_by', { enum: ['rules', 'ai'] })
      .notNull()
      .default('rules'),
    status: text('status', { enum: ['open', 'reminded', 'done', 'dismissed'] })
      .notNull()
      .default('open'),
    reminderId: text('reminder_id').references(() => reminders.id, { onDelete: 'set null' }),
    resolvedAt: instant('resolved_at'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('open_loops_key_idx').on(t.key),
    index('open_loops_status_idx').on(t.status),
    index('open_loops_person_idx').on(t.personId),
    index('open_loops_reminder_idx').on(t.reminderId),
  ],
);
