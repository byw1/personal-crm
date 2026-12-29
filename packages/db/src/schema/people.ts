import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  primaryKey,
  check,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import { genId, instant, timestamps } from './_helpers.js';

/**
 * The core model: people, the companies they work at, and everything a
 * personal CRM hangs off a person (notes, touches, reminders, dates,
 * relationships, circles, tags).
 *
 * Conventions:
 * - Ids are prefixed strings (`per_…`, `co_…`), see `genId`.
 * - Instants are epoch milliseconds (`Date` in code). Calendar days with no
 *   time (`met_on`, `due_on`) are `YYYY-MM-DD` text, so a birthday never
 *   shifts with a time zone.
 * - `archived_at` hides a record from lists but keeps it; `deleted_at` puts it
 *   in the trash (restorable until emptied). Queries filter both.
 */

// ─── Circles ──────────────────────────────────────────────────────────────────

/**
 * How close someone is, and so how often to check in: Inner every 2 weeks,
 * Close monthly, Network quarterly. A person is in at most one circle; their
 * own `cadence_days` overrides the circle's. The migration seeds the defaults.
 */
export const circles = sqliteTable('circles', {
  id: text('id').primaryKey().$defaultFn(genId('cir')),
  name: text('name').notNull(),
  /** Days between check-ins. Null: no cadence (no nudges). */
  cadenceDays: integer('cadence_days'),
  /** A Tailwind-ish colour name for the dot: `rose`, `amber`, `sky`… */
  color: text('color').notNull().default('neutral'),
  sort: integer('sort').notNull().default(0),
  ...timestamps,
});

// ─── Companies ────────────────────────────────────────────────────────────────

export const companies = sqliteTable(
  'companies',
  {
    id: text('id').primaryKey().$defaultFn(genId('co')),
    name: text('name').notNull(),
    /** Bare lowercase domain (`stripe.com`), for matching emails and dedupe. */
    domain: text('domain'),
    website: text('website'),
    /** One or two lines: what they do, why they matter to you. */
    summary: text('summary'),
    city: text('city'),
    region: text('region'),
    country: text('country'),
    archivedAt: instant('archived_at'),
    deletedAt: instant('deleted_at'),
    ...timestamps,
  },
  (t) => [
    index('companies_name_idx').on(sql`${t.name} collate nocase`),
    index('companies_domain_idx').on(t.domain),
  ],
);

// ─── People ───────────────────────────────────────────────────────────────────

export const people = sqliteTable(
  'people',
  {
    id: text('id').primaryKey().$defaultFn(genId('per')),
    firstName: text('first_name').notNull(),
    lastName: text('last_name'),
    nickname: text('nickname'),
    /** The line at the top of their page: who they are, in your words. */
    summary: text('summary'),
    /** Relative path of their photo inside the data folder. */
    photoPath: text('photo_path'),

    // How we met (item 25)
    howWeMet: text('how_we_met'),
    /** `YYYY-MM-DD`, or `YYYY-MM` / `YYYY` when that's all you remember. */
    metOn: text('met_on'),
    introducedById: text('introduced_by_id').references((): AnySQLiteColumn => people.id, {
      onDelete: 'set null',
    }),

    // Where they live (item 26). Free text, matched case-insensitively.
    city: text('city'),
    region: text('region'),
    country: text('country'),
    /** IANA zone, e.g. `America/Chicago`, for "it's 11pm there". */
    timeZone: text('time_zone'),
    latitude: real('latitude'),
    longitude: real('longitude'),

    // Keeping in touch
    circleId: text('circle_id').references(() => circles.id, { onDelete: 'set null' }),
    /** Overrides the circle's cadence. 0 means "never nudge". */
    cadenceDays: integer('cadence_days'),
    /** Latest touch's `occurred_at`, kept in step by the touch code. */
    lastTouchAt: instant('last_touch_at'),
    /** Hide cadence nudges until then. */
    snoozedUntil: instant('snoozed_until'),
    starred: integer('starred', { mode: 'boolean' }).notNull().default(false),

    /** Hidden from everything that uses a key: API, MCP, webhooks, capture key, Comms. */
    private: integer('private', { mode: 'boolean' }).notNull().default(false),

    /** Where the record came from: `manual`, `import:vcard`, `capture`… */
    source: text('source').notNull().default('manual'),
    archivedAt: instant('archived_at'),
    deletedAt: instant('deleted_at'),
    ...timestamps,
  },
  (t) => [
    index('people_name_idx').on(
      sql`${t.firstName} collate nocase`,
      sql`${t.lastName} collate nocase`,
    ),
    index('people_city_idx').on(sql`${t.city} collate nocase`),
    index('people_circle_idx').on(t.circleId),
    index('people_last_touch_idx').on(t.lastTouchAt),
    index('people_introduced_by_idx').on(t.introducedById),
  ],
);

/** Emails, phones, links and addresses. Many per person. */
export const contactMethods = sqliteTable(
  'contact_methods',
  {
    id: text('id').primaryKey().$defaultFn(genId('cm')),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['email', 'phone', 'url', 'social', 'address', 'other'] }).notNull(),
    /** `work`, `home`, `LinkedIn`, `Instagram`… */
    label: text('label'),
    value: text('value').notNull(),
    /** Lowercased email, digits-only phone, bare URL: for lookups and duplicate finding. */
    normalized: text('normalized'),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
    sort: integer('sort').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index('contact_methods_person_idx').on(t.personId),
    index('contact_methods_normalized_idx').on(t.kind, t.normalized),
  ],
);

/** Where someone works or worked. `ended_on` null means current. */
export const positions = sqliteTable(
  'positions',
  {
    id: text('id').primaryKey().$defaultFn(genId('pos')),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    title: text('title'),
    startedOn: text('started_on'),
    endedOn: text('ended_on'),
    ...timestamps,
  },
  (t) => [
    index('positions_person_idx').on(t.personId),
    index('positions_company_idx').on(t.companyId),
  ],
);

/**
 * How two people are connected: "Ana is Sam's partner". Stored once, read
 * from both sides (see `inverseRelationship` in @crm/core). When the other
 * person isn't in the CRM (a friend's kids), `related_name` holds their name.
 */
export const relationships = sqliteTable(
  'relationships',
  {
    id: text('id').primaryKey().$defaultFn(genId('rel')),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    relatedPersonId: text('related_person_id').references(() => people.id, {
      onDelete: 'cascade',
    }),
    relatedName: text('related_name'),
    /** What the related person is to `person_id`. */
    kind: text('kind', {
      enum: ['partner', 'spouse', 'child', 'parent', 'sibling', 'friend', 'colleague', 'other'],
    }).notNull(),
    label: text('label'),
    ...timestamps,
  },
  (t) => [
    index('relationships_person_idx').on(t.personId),
    index('relationships_related_idx').on(t.relatedPersonId),
    check(
      'relationships_has_other_side',
      sql`${t.relatedPersonId} is not null or ${t.relatedName} is not null`,
    ),
  ],
);

/**
 * Birthdays, anniversaries and other yearly dates (item 22). The year is
 * optional, since you often know a birthday but not the year.
 */
export const importantDates = sqliteTable(
  'important_dates',
  {
    id: text('id').primaryKey().$defaultFn(genId('dat')),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['birthday', 'anniversary', 'other'] }).notNull(),
    /** Shown for `other`, e.g. "Started at Stripe", "Daughter Mia's birthday". */
    label: text('label'),
    month: integer('month').notNull(),
    day: integer('day').notNull(),
    year: integer('year'),
    /** Remind this many days ahead, every year. Null: no reminder. */
    remindDaysBefore: integer('remind_days_before').default(0),
    ...timestamps,
  },
  (t) => [
    index('important_dates_person_idx').on(t.personId),
    index('important_dates_month_day_idx').on(t.month, t.day),
    check('important_dates_month', sql`${t.month} between 1 and 12`),
    check('important_dates_day', sql`${t.day} between 1 and 31`),
  ],
);

// ─── Activity ─────────────────────────────────────────────────────────────────

/**
 * A touch: any time you were in contact (called, texted, met). Can involve
 * several people (a dinner), and logging one moves each person's
 * `last_touch_at` and so resets their cadence.
 */
export const touches = sqliteTable(
  'touches',
  {
    id: text('id').primaryKey().$defaultFn(genId('tch')),
    kind: text('kind', {
      enum: ['call', 'text', 'meet', 'video', 'email', 'social', 'other'],
    }).notNull(),
    occurredAt: instant('occurred_at').notNull(),
    /** Optional markdown: what you talked about. */
    body: text('body'),
    deletedAt: instant('deleted_at'),
    ...timestamps,
  },
  (t) => [index('touches_occurred_idx').on(t.occurredAt)],
);

export const touchPeople = sqliteTable(
  'touch_people',
  {
    touchId: text('touch_id')
      .notNull()
      .references(() => touches.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.touchId, t.personId] }),
    index('touch_people_person_idx').on(t.personId),
  ],
);

/**
 * Markdown notes (item 24). A note can be about one person or company (its
 * subject) and mention others with `@[Name](per_id)`; every mention is
 * listed in `note_mentions`, so the note shows on each of their timelines.
 */
export const notes = sqliteTable(
  'notes',
  {
    id: text('id').primaryKey().$defaultFn(genId('note')),
    body: text('body').notNull(),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    /** Set when the note was written while logging a touch. */
    touchId: text('touch_id').references(() => touches.id, { onDelete: 'set null' }),
    /** Pinned notes sit at the top of the subject's page, newest pin first. */
    pinnedAt: instant('pinned_at'),
    deletedAt: instant('deleted_at'),
    ...timestamps,
  },
  (t) => [
    index('notes_person_idx').on(t.personId, t.createdAt),
    index('notes_company_idx').on(t.companyId, t.createdAt),
    index('notes_touch_idx').on(t.touchId),
  ],
);

export const noteMentions = sqliteTable(
  'note_mentions',
  {
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'cascade' }),
  },
  (t) => [
    uniqueIndex('note_mentions_person_uq').on(t.noteId, t.personId),
    uniqueIndex('note_mentions_company_uq').on(t.noteId, t.companyId),
    index('note_mentions_person_idx').on(t.personId),
    index('note_mentions_company_idx').on(t.companyId),
    check('note_mentions_one_target', sql`(${t.personId} is null) <> (${t.companyId} is null)`),
  ],
);

/**
 * "Talk about next time" (item 21): things to bring up, shown when you log a
 * touch with them and ticked off once raised.
 */
export const talkingPoints = sqliteTable(
  'talking_points',
  {
    id: text('id').primaryKey().$defaultFn(genId('tp')),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    doneAt: instant('done_at'),
    /** The touch it was raised in, when ticked off while logging one. */
    touchId: text('touch_id').references(() => touches.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('talking_points_person_idx').on(t.personId, t.doneAt),
    index('talking_points_touch_idx').on(t.touchId),
  ],
);

/**
 * Things to do by a day: "send Sam the deck", "follow up in 2 weeks".
 * Yearly date reminders are computed from `important_dates`, not stored here.
 */
export const reminders = sqliteTable(
  'reminders',
  {
    id: text('id').primaryKey().$defaultFn(genId('rem')),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    companyId: text('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** `YYYY-MM-DD`. */
    dueOn: text('due_on').notNull(),
    repeat: text('repeat', { enum: ['none', 'weekly', 'monthly', 'yearly'] })
      .notNull()
      .default('none'),
    /** `YYYY-MM-DD`: hidden until then. */
    snoozedUntil: text('snoozed_until'),
    doneAt: instant('done_at'),
    deletedAt: instant('deleted_at'),
    ...timestamps,
  },
  (t) => [
    index('reminders_due_idx').on(t.doneAt, t.dueOn),
    index('reminders_person_idx').on(t.personId),
    index('reminders_company_idx').on(t.companyId),
  ],
);

// ─── Tags ─────────────────────────────────────────────────────────────────────

export const tags = sqliteTable(
  'tags',
  {
    id: text('id').primaryKey().$defaultFn(genId('tag')),
    name: text('name').notNull(),
    color: text('color').notNull().default('neutral'),
    ...timestamps,
  },
  (t) => [uniqueIndex('tags_name_uq').on(sql`${t.name} collate nocase`)],
);

export const personTags = sqliteTable(
  'person_tags',
  {
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.personId, t.tagId] }), index('person_tags_tag_idx').on(t.tagId)],
);

export const companyTags = sqliteTable(
  'company_tags',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.tagId] }),
    index('company_tags_tag_idx').on(t.tagId),
  ],
);

export type Person = typeof people.$inferSelect;
export type NewPerson = typeof people.$inferInsert;
export type Company = typeof companies.$inferSelect;
export type Note = typeof notes.$inferSelect;
export type Touch = typeof touches.$inferSelect;
export type Reminder = typeof reminders.$inferSelect;
export type ImportantDate = typeof importantDates.$inferSelect;
export type Relationship = typeof relationships.$inferSelect;
export type ContactMethod = typeof contactMethods.$inferSelect;
export type Circle = typeof circles.$inferSelect;
export type Tag = typeof tags.$inferSelect;
