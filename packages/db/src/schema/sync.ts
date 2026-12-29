import { sqliteTable, text, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { genId, instant, timestamps } from './_helpers.js';
import { people, touches } from './people.js';

/**
 * Which record in another app is which person here: Apple Contacts
 * (`source = 'apple-contacts'`, `external_id` = the contact's identifier on
 * that Mac), Google Contacts (`google-contacts`, its resource name) and Comms. A null `person_id` means "don't bring this one in":
 * the person was deleted here, or the suggestion to add them was dismissed.
 */
export const externalLinks = sqliteTable(
  'external_links',
  {
    id: text('id').primaryKey().$defaultFn(genId('xl')),
    source: text('source').notNull(),
    externalId: text('external_id').notNull(),
    personId: text('person_id').references(() => people.id, { onDelete: 'set null' }),
    /** Hash of the record as last synced, so an unchanged one is skipped. */
    fingerprint: text('fingerprint'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('external_links_source_ext_idx').on(t.source, t.externalId),
    index('external_links_person_idx').on(t.personId),
  ],
);

/**
 * The review queue for data that flows in by itself (Apple Contacts, the
 * calendar). Nothing changes until you accept a suggestion, unless you turned
 * on auto-logging for meetings. One row per thing in the other app
 * (`source` + `external_id`), so a sync that runs again updates the row
 * instead of adding another.
 *
 * - `contact_new`: someone in Apple Contacts who isn't here. `payload` is an
 *   `ImportedContact`.
 * - `contact_update`: details Apple Contacts has that the person here lacks.
 *   `payload` is an `ImportedContact` holding only those details.
 * - `meeting`: a past calendar event with people you have. `payload` is a
 *   `MeetingPayload` (server/model/sync.ts).
 *
 * `fingerprint` is a hash of what the other app sent, so an unchanged record
 * is skipped and a dismissed one stays dismissed until it changes.
 */
export const syncSuggestions = sqliteTable(
  'sync_suggestions',
  {
    id: text('id').primaryKey().$defaultFn(genId('sug')),
    kind: text('kind', {
      enum: ['contact_new', 'contact_update', 'meeting', 'transcript', 'job_change', 'capture'],
    }).notNull(),
    source: text('source').notNull(),
    externalId: text('external_id').notNull(),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    payload: text('payload', { mode: 'json' }).$type<unknown>().notNull(),
    fingerprint: text('fingerprint').notNull(),
    status: text('status', { enum: ['pending', 'accepted', 'dismissed'] })
      .notNull()
      .default('pending'),
    /** When it happened in the other app (a meeting's start), for sorting. */
    occurredAt: instant('occurred_at'),
    resolvedAt: instant('resolved_at'),
    touchId: text('touch_id').references(() => touches.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('sync_suggestions_source_ext_idx').on(t.source, t.externalId),
    index('sync_suggestions_status_idx').on(t.status, t.kind),
    index('sync_suggestions_person_idx').on(t.personId),
    index('sync_suggestions_touch_idx').on(t.touchId),
  ],
);
