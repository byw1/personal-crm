import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { genId, instant, timestamps } from './_helpers.js';
import { people } from './people.js';

/**
 * Custom fields: the details you want to keep that the CRM has no column for
 * ("Diet", "Shirt size", "Kids' school"). A field is defined once and shows
 * on everyone; `custom_values` holds what each person has.
 *
 * `value` is always text in one canonical shape per kind, so it can be
 * searched, compared and exported without knowing the kind (see
 * `parseFieldValue` in @crm/core): a number is `1200.5`, a date is
 * `YYYY-MM-DD`, yes/no is `yes` or `no`. No row means not filled in.
 */
export const customFields = sqliteTable(
  'custom_fields',
  {
    id: text('id').primaryKey().$defaultFn(genId('fld')),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['text', 'number', 'date', 'link', 'choice', 'yesno'] })
      .notNull()
      .default('text'),
    /** For `choice`: what you can pick, in order. */
    options: text('options', { mode: 'json' }).$type<string[]>().notNull().default([]),
    sort: integer('sort').notNull().default(0),
    /** In the trash: hidden everywhere, with its values kept until it's emptied. */
    deletedAt: instant('deleted_at'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('custom_fields_name_uq')
      .on(sql`${t.name} collate nocase`)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export const customValues = sqliteTable(
  'custom_values',
  {
    id: text('id').primaryKey().$defaultFn(genId('cv')),
    fieldId: text('field_id')
      .notNull()
      .references(() => customFields.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    value: text('value').notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('custom_values_person_field_uq').on(t.personId, t.fieldId),
    index('custom_values_field_idx').on(t.fieldId, t.value),
  ],
);

export type CustomField = typeof customFields.$inferSelect;
export type CustomValue = typeof customValues.$inferSelect;
