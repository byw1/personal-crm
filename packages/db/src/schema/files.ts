import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, blob, index, check } from 'drizzle-orm/sqlite-core';
import { genId, instant, timestamps } from './_helpers.js';
import { notes, people } from './people.js';

/**
 * Files and photos on a person or a note. What you list and sort by is here;
 * the bytes are in `file_data`, so a query over files never reads them.
 *
 * They live in the database rather than loose in the data folder so that
 * everything that looks after the database looks after them too: backups,
 * restore, encryption, going back a version, and one-file moves.
 */
export const files = sqliteTable(
  'files',
  {
    id: text('id').primaryKey().$defaultFn(genId('file')),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    noteId: text('note_id').references(() => notes.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Worked out from the bytes for the kinds the app shows; else what the browser said. */
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    hasThumb: integer('has_thumb', { mode: 'boolean' }).notNull().default(false),
    deletedAt: instant('deleted_at'),
    ...timestamps,
  },
  (t) => [
    index('files_person_idx').on(t.personId, t.createdAt),
    index('files_note_idx').on(t.noteId),
    check('files_one_home', sql`(${t.personId} is null) <> (${t.noteId} is null)`),
  ],
);

export const fileData = sqliteTable('file_data', {
  fileId: text('file_id')
    .primaryKey()
    .references(() => files.id, { onDelete: 'cascade' }),
  /** A small JPEG for photos, made in the browser. First, so reading it skips `data`. */
  thumb: blob('thumb', { mode: 'buffer' }),
  data: blob('data', { mode: 'buffer' }).notNull(),
});

export type FileRow = typeof files.$inferSelect;
