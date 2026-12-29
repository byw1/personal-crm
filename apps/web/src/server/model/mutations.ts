/**
 * Writes to the core model. Plain functions over a `Database`, with no
 * Next.js in them, so tests run them against an in-memory database and the
 * server actions stay thin. Anything that keeps derived data in step
 * (mentions, last touch) lives here, so every caller gets it right.
 */
import {
  and,
  appSettings,
  circles,
  companies,
  contactMethods,
  emailPeople,
  eq,
  events,
  externalLinks,
  files,
  importantDates,
  inArray,
  noteMentions,
  notes,
  people,
  personTags,
  positions,
  relationships,
  reminders,
  sql,
  syncSuggestions,
  openLoops,
  tags,
  talkingPoints,
  touchPeople,
  touches,
  type Database,
  type NewPerson,
} from '@crm/db';
import {
  contactKeys,
  domainOf,
  guessContactKind,
  isValidMonthDay,
  nextRepeat,
  normalizeContact,
  parseDay,
  parseMentions,
  type ContactKind,
  type ImportedContact,
  type RelationshipKind,
} from '@crm/core';
import { createField, findField, getFieldValue, mergeFieldValues, setFieldValue } from './fields';

export class InputError extends Error {}

const clean = (v: string | null | undefined) => {
  const t = (v ?? '').trim();
  return t ? t : null;
};

// ─── Companies ────────────────────────────────────────────────────────────────

/** Find a company by name (any case), or create it. Restores it from the trash if needed. */
export function findOrCreateCompany(db: Database, name: string): string {
  const n = name.trim();
  if (!n) throw new InputError('Enter a company name.');
  const existing = db
    .select({ id: companies.id, deletedAt: companies.deletedAt })
    .from(companies)
    .where(sql`${companies.name} = ${n} collate nocase`)
    .orderBy(sql`${companies.deletedAt} is not null`)
    .get();
  if (existing) {
    if (existing.deletedAt) {
      db.update(companies).set({ deletedAt: null }).where(eq(companies.id, existing.id)).run();
    }
    return existing.id;
  }
  return db.insert(companies).values({ name: n }).returning({ id: companies.id }).get().id;
}

export interface CompanyInput {
  name: string;
  website?: string | null;
  summary?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
}

export function createCompany(db: Database, input: CompanyInput): string {
  const name = clean(input.name);
  if (!name) throw new InputError('Enter a company name.');
  const website = clean(input.website);
  return db
    .insert(companies)
    .values({
      name,
      website,
      domain: domainOf(website),
      summary: clean(input.summary),
      city: clean(input.city),
      region: clean(input.region),
      country: clean(input.country),
    })
    .returning({ id: companies.id })
    .get().id;
}

export function updateCompany(db: Database, id: string, input: CompanyInput): void {
  const name = clean(input.name);
  if (!name) throw new InputError('Enter a company name.');
  const website = clean(input.website);
  db.update(companies)
    .set({
      name,
      website,
      domain: domainOf(website),
      summary: clean(input.summary),
      city: clean(input.city),
      region: clean(input.region),
      country: clean(input.country),
    })
    .where(eq(companies.id, id))
    .run();
}

// ─── People ───────────────────────────────────────────────────────────────────

export interface NewPersonInput {
  firstName: string;
  lastName?: string | null;
  company?: string | null;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
  circleId?: string | null;
  howWeMet?: string | null;
  introducedById?: string | null;
  /** A profile or website, filed as social or url by its shape. */
  link?: string | null;
  /** Becomes the first note on their page. */
  note?: string | null;
  source?: string;
}

/** Create someone with the few details people usually know on day one. */
export function createPerson(db: Database, input: NewPersonInput): string {
  const firstName = clean(input.firstName);
  if (!firstName) throw new InputError('Enter a first name.');
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const id = t
      .insert(people)
      .values({
        firstName,
        lastName: clean(input.lastName),
        city: clean(input.city),
        circleId: clean(input.circleId),
        howWeMet: clean(input.howWeMet),
        introducedById: clean(input.introducedById),
        source: input.source ?? 'manual',
      })
      .returning({ id: people.id })
      .get().id;
    if (clean(input.company)) {
      addPosition(t, id, { company: input.company!, title: input.title });
    }
    if (clean(input.email))
      addContact(t, id, { kind: 'email', value: input.email!, isPrimary: true });
    if (clean(input.phone))
      addContact(t, id, { kind: 'phone', value: input.phone!, isPrimary: true });
    if (clean(input.link)) {
      const kind = guessContactKind(input.link!) === 'social' ? 'social' : 'url';
      addContact(t, id, { kind, value: input.link! });
    }
    if (clean(input.note)) createNote(t, { body: input.note!, personId: id });
    return id;
  });
}

export type PersonPatch = Partial<
  Pick<
    NewPerson,
    | 'firstName'
    | 'lastName'
    | 'nickname'
    | 'summary'
    | 'howWeMet'
    | 'metOn'
    | 'introducedById'
    | 'city'
    | 'region'
    | 'country'
    | 'timeZone'
    | 'circleId'
    | 'cadenceDays'
    | 'starred'
    | 'archivedAt'
    | 'deletedAt'
    | 'snoozedUntil'
  >
>;

export function updatePerson(db: Database, id: string, patch: PersonPatch): void {
  if (patch.firstName !== undefined && !clean(patch.firstName)) {
    throw new InputError('Enter a first name.');
  }
  if (patch.introducedById && patch.introducedById === id) {
    throw new InputError('Someone can’t introduce you to themselves.');
  }
  db.update(people).set(patch).where(eq(people.id, id)).run();
}

/** Ids for these tag names (any case, no repeats), creating tags that don't exist yet. */
export function tagIdsFor(db: Database, names: string[]): string[] {
  const wanted = [
    ...new Map(
      names
        .map((n) => n.trim())
        .filter(Boolean)
        .map((n) => [n.toLowerCase(), n]),
    ).values(),
  ];
  return wanted.map((name) => {
    const found = db
      .select({ id: tags.id })
      .from(tags)
      .where(sql`${tags.name} = ${name} collate nocase`)
      .get();
    return found?.id ?? db.insert(tags).values({ name }).returning({ id: tags.id }).get().id;
  });
}

/** Replace someone's tags with these names, creating tags that don't exist yet. */
export function setPersonTags(db: Database, personId: string, names: string[]): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const ids = tagIdsFor(t, names);
    t.delete(personTags).where(eq(personTags.personId, personId)).run();
    for (const tagId of ids) t.insert(personTags).values({ personId, tagId }).run();
  });
}

/** Add tags to people, keeping the tags they already have. */
export function addPersonTags(db: Database, personIds: string[], names: string[]): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const ids = tagIdsFor(t, names);
    for (const personId of personIds)
      for (const tagId of ids)
        t.insert(personTags).values({ personId, tagId }).onConflictDoNothing().run();
  });
}

// ─── Contact details, jobs, dates, relationships ──────────────────────────────

export function addContact(
  db: Database,
  personId: string,
  input: { kind: ContactKind; value: string; label?: string | null; isPrimary?: boolean },
): string {
  const value = clean(input.value);
  if (!value) throw new InputError('Enter a value.');
  if (input.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new InputError('That doesn’t look like an email address.');
  }
  return db
    .insert(contactMethods)
    .values({
      personId,
      kind: input.kind,
      value,
      label: clean(input.label),
      normalized: normalizeContact(input.kind, value),
      isPrimary: input.isPrimary ?? false,
    })
    .returning({ id: contactMethods.id })
    .get().id;
}

export function addPosition(
  db: Database,
  personId: string,
  input: {
    company: string;
    title?: string | null;
    startedOn?: string | null;
    endedOn?: string | null;
  },
): string {
  const companyId = findOrCreateCompany(db, input.company);
  return db
    .insert(positions)
    .values({
      personId,
      companyId,
      title: clean(input.title),
      startedOn: clean(input.startedOn),
      endedOn: clean(input.endedOn),
    })
    .returning({ id: positions.id })
    .get().id;
}

export function addImportantDate(
  db: Database,
  personId: string,
  input: {
    kind: 'birthday' | 'anniversary' | 'other';
    label?: string | null;
    month: number;
    day: number;
    year?: number | null;
    remindDaysBefore?: number | null;
  },
): string {
  if (!isValidMonthDay(input.month, input.day, input.year)) {
    throw new InputError('That date doesn’t exist.');
  }
  if (input.kind === 'other' && !clean(input.label)) {
    throw new InputError('Say what the date is.');
  }
  return db
    .insert(importantDates)
    .values({
      personId,
      kind: input.kind,
      label: clean(input.label),
      month: input.month,
      day: input.day,
      year: input.year || null,
      remindDaysBefore: input.remindDaysBefore ?? null,
    })
    .returning({ id: importantDates.id })
    .get().id;
}

export function addRelationship(
  db: Database,
  personId: string,
  input: {
    kind: RelationshipKind;
    relatedPersonId?: string | null;
    relatedName?: string | null;
    label?: string | null;
  },
): string {
  const relatedPersonId = clean(input.relatedPersonId);
  const relatedName = relatedPersonId ? null : clean(input.relatedName);
  if (!relatedPersonId && !relatedName) throw new InputError('Pick a person or type a name.');
  if (relatedPersonId === personId) throw new InputError('Pick someone else.');
  return db
    .insert(relationships)
    .values({ personId, kind: input.kind, relatedPersonId, relatedName, label: clean(input.label) })
    .returning({ id: relationships.id })
    .get().id;
}

// ─── Notes and mentions ───────────────────────────────────────────────────────

/** Make `note_mentions` match the @mentions in the body (the subject itself isn't listed). */
function syncMentions(
  db: Database,
  noteId: string,
  body: string,
  subject: { personId?: string | null; companyId?: string | null },
) {
  db.delete(noteMentions).where(eq(noteMentions.noteId, noteId)).run();
  const found = parseMentions(body);
  const personIds = found
    .filter((m) => m.kind === 'person' && m.id !== subject.personId)
    .map((m) => m.id);
  const companyIds = found
    .filter((m) => m.kind === 'company' && m.id !== subject.companyId)
    .map((m) => m.id);
  // Only link records that exist; a stale token stays as plain text.
  const realPeople = personIds.length
    ? db.select({ id: people.id }).from(people).where(inArray(people.id, personIds)).all()
    : [];
  const realCompanies = companyIds.length
    ? db.select({ id: companies.id }).from(companies).where(inArray(companies.id, companyIds)).all()
    : [];
  for (const { id } of realPeople) db.insert(noteMentions).values({ noteId, personId: id }).run();
  for (const { id } of realCompanies)
    db.insert(noteMentions).values({ noteId, companyId: id }).run();
}

export function createNote(
  db: Database,
  input: {
    body: string;
    personId?: string | null;
    companyId?: string | null;
    touchId?: string | null;
    pinned?: boolean;
  },
): string {
  const body = (input.body ?? '').trim();
  if (!body) throw new InputError('Write something first.');
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const id = t
      .insert(notes)
      .values({
        body,
        personId: input.personId ?? null,
        companyId: input.companyId ?? null,
        touchId: input.touchId ?? null,
        pinnedAt: input.pinned ? new Date() : null,
      })
      .returning({ id: notes.id })
      .get().id;
    syncMentions(t, id, body, input);
    return id;
  });
}

export function updateNote(db: Database, id: string, body: string): void {
  const text = body.trim();
  if (!text) throw new InputError('A note can’t be empty. Delete it instead.');
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const note = t.select().from(notes).where(eq(notes.id, id)).get();
    if (!note) throw new InputError('That note is gone.');
    t.update(notes).set({ body: text }).where(eq(notes.id, id)).run();
    syncMentions(t, id, text, note);
  });
}

export function setNotePinned(db: Database, id: string, pinned: boolean): void {
  db.update(notes)
    .set({ pinnedAt: pinned ? new Date() : null })
    .where(eq(notes.id, id))
    .run();
}

// ─── Touches ──────────────────────────────────────────────────────────────────

export type TouchKind = 'call' | 'text' | 'meet' | 'video' | 'email' | 'social' | 'other';

/**
 * Log that you were in touch. Moves each person's last-touch time (which
 * resets their cadence), and ticks off the talking points you raised.
 */
export function logTouch(
  db: Database,
  input: {
    personIds: string[];
    kind: TouchKind;
    occurredAt?: Date;
    body?: string | null;
    talkingPointIds?: string[];
  },
): string {
  const personIds = [...new Set(input.personIds.filter(Boolean))];
  if (personIds.length === 0) throw new InputError('Pick who you were in touch with.');
  const occurredAt = input.occurredAt ?? new Date();
  if (occurredAt.getTime() > Date.now() + 5 * 60_000) {
    throw new InputError('That’s in the future. Add a reminder instead.');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const id = t
      .insert(touches)
      .values({ kind: input.kind, occurredAt, body: clean(input.body) })
      .returning({ id: touches.id })
      .get().id;
    for (const personId of personIds) t.insert(touchPeople).values({ touchId: id, personId }).run();
    refreshLastTouch(t, personIds);
    if (input.talkingPointIds?.length) {
      t.update(talkingPoints)
        .set({ doneAt: new Date(), touchId: id })
        .where(
          and(
            inArray(talkingPoints.id, input.talkingPointIds),
            inArray(talkingPoints.personId, personIds),
          ),
        )
        .run();
    }
    return id;
  });
}

/** Recompute `last_touch_at` from the touches that remain (after a log, edit or delete). */
export function refreshLastTouch(db: Database, personIds: string[]): void {
  for (const personId of personIds) {
    db.update(people)
      .set({
        lastTouchAt: sql`(select max(${touches.occurredAt}) from ${touches}
          join ${touchPeople} on ${touchPeople.touchId} = ${touches.id}
          where ${touchPeople.personId} = ${personId} and ${touches.deletedAt} is null)`,
      })
      .where(eq(people.id, personId))
      .run();
  }
}

export function deleteTouch(db: Database, id: string): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const who = t
      .select({ personId: touchPeople.personId })
      .from(touchPeople)
      .where(eq(touchPeople.touchId, id))
      .all();
    t.update(touches).set({ deletedAt: new Date() }).where(eq(touches.id, id)).run();
    refreshLastTouch(
      t,
      who.map((w) => w.personId),
    );
  });
}

export function addTalkingPoint(db: Database, personId: string, body: string): string {
  const text = clean(body);
  if (!text) throw new InputError('Write what to bring up.');
  return db
    .insert(talkingPoints)
    .values({ personId, body: text })
    .returning({ id: talkingPoints.id })
    .get().id;
}

// ─── Check-ins: snoozes, reminders, circles, reviews ──────────────────────────

/** Start of a calendar day in the server's time zone (the Mac mini's). */
export function startOfDay(day: string): Date {
  const p = parseDay(day);
  if (!p) throw new InputError('Pick a day.');
  return new Date(p.year, p.month - 1, p.day);
}

/** Hide someone's cadence nudge until `day` (`YYYY-MM-DD`); null wakes them now. */
export function snoozePerson(db: Database, id: string, day: string | null): void {
  db.update(people)
    .set({ snoozedUntil: day ? startOfDay(day) : null })
    .where(eq(people.id, id))
    .run();
}

export type ReminderRepeat = 'none' | 'weekly' | 'monthly' | 'yearly';

export function addReminder(
  db: Database,
  input: {
    personId?: string | null;
    companyId?: string | null;
    title: string;
    dueOn: string;
    repeat?: ReminderRepeat;
  },
): string {
  const title = clean(input.title);
  if (!title) throw new InputError('Say what to do.');
  if (!parseDay(input.dueOn)) throw new InputError('Pick a day.');
  return db
    .insert(reminders)
    .values({
      personId: input.personId ?? null,
      companyId: input.companyId ?? null,
      title,
      dueOn: input.dueOn,
      repeat: input.repeat ?? 'none',
    })
    .returning({ id: reminders.id })
    .get().id;
}

/**
 * Tick a reminder off. A repeating one comes back as a new reminder on its
 * next day, so the done one stays in history. Returns the new one's id.
 */
export function completeReminder(db: Database, id: string, today: string): string | null {
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const r = t.select().from(reminders).where(eq(reminders.id, id)).get();
    if (!r || r.doneAt) return null;
    t.update(reminders).set({ doneAt: new Date() }).where(eq(reminders.id, id)).run();
    const next = nextRepeat(r.dueOn, r.repeat, today);
    if (!next) return null;
    return addReminder(t, {
      personId: r.personId,
      companyId: r.companyId,
      title: r.title,
      dueOn: next,
      repeat: r.repeat,
    });
  });
}

/** Undo a tick: reopen it and drop the repeat it spawned, if that is untouched. */
export function reopenReminder(db: Database, id: string, spawnedId?: string | null): void {
  db.transaction((tx) => {
    tx.update(reminders).set({ doneAt: null }).where(eq(reminders.id, id)).run();
    if (spawnedId) {
      tx.delete(reminders)
        .where(and(eq(reminders.id, spawnedId), sql`${reminders.doneAt} is null`))
        .run();
    }
  });
}

export function snoozeReminder(db: Database, id: string, day: string | null): void {
  if (day && !parseDay(day)) throw new InputError('Pick a day.');
  db.update(reminders).set({ snoozedUntil: day }).where(eq(reminders.id, id)).run();
}

export function deleteReminder(db: Database, id: string): void {
  db.update(reminders).set({ deletedAt: new Date() }).where(eq(reminders.id, id)).run();
}

/** Rename a circle or change its preset cadence (null: no check-ins). */
export function updateCircle(
  db: Database,
  id: string,
  patch: { name?: string; cadenceDays?: number | null },
): void {
  const set: { name?: string; cadenceDays?: number | null } = {};
  if (patch.name !== undefined) {
    const name = clean(patch.name);
    if (!name) throw new InputError('Give the circle a name.');
    set.name = name;
  }
  if (patch.cadenceDays !== undefined) {
    if (patch.cadenceDays !== null && !(patch.cadenceDays > 0 && patch.cadenceDays <= 3650)) {
      throw new InputError('Pick how often to check in.');
    }
    set.cadenceDays = patch.cadenceDays;
  }
  db.update(circles).set(set).where(eq(circles.id, id)).run();
}

export function setPersonCircle(db: Database, id: string, circleId: string | null): void {
  db.update(people).set({ circleId }).where(eq(people.id, id)).run();
}

export const REVIEW_SETTING = 'review.last_finished_at';

export function markReviewFinished(db: Database, at = new Date()): void {
  db.insert(appSettings)
    .values({ key: REVIEW_SETTING, value: at.getTime() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: at.getTime() } })
    .run();
}

export function lastReviewFinished(db: Database): Date | null {
  const row = db.select().from(appSettings).where(eq(appSettings.key, REVIEW_SETTING)).get();
  return typeof row?.value === 'number' ? new Date(row.value) : null;
}

// ─── Import ───────────────────────────────────────────────────────────────────

/** What to do with one imported contact: make someone new, or fill in someone you have. */
export interface ImportItem {
  contact: ImportedContact;
  /** Add the contact's missing details to this person instead of creating one. */
  mergeIntoId?: string | null;
}

export interface ImportResult {
  created: string[];
  updated: string[];
}

const linkKind = (v: string): ContactKind => (guessContactKind(v) === 'social' ? 'social' : 'url');

/** Keys of the details someone already has, so a merge only adds new ones. */
function existingKeys(db: Database, personId: string): Set<string> {
  const rows = db
    .select({ kind: contactMethods.kind, value: contactMethods.value })
    .from(contactMethods)
    .where(eq(contactMethods.personId, personId))
    .all();
  const keys = contactKeys({
    emails: rows.filter((r) => r.kind === 'email').map((r) => ({ value: r.value, label: null })),
    phones: rows.filter((r) => r.kind === 'phone').map((r) => ({ value: r.value, label: null })),
    links: rows
      .filter((r) => r.kind === 'url' || r.kind === 'social')
      .map((r) => ({ value: r.value, label: null })),
  });
  for (const r of rows)
    if (r.kind === 'address') keys.push(`address:${normalizeContact('address', r.value)}`);
  return new Set(keys);
}

/** Add an imported contact's details to a person: only what they don't have yet. */
function fillFromImport(db: Database, personId: string, c: ImportedContact, isNew: boolean): void {
  const have = isNew ? new Set<string>() : existingKeys(db, personId);
  const add = (
    kind: ContactKind,
    value: string,
    label: string | null,
    key: string | undefined,
    primary: boolean,
  ) => {
    if (key && have.has(key)) return;
    if (key) have.add(key);
    addContact(db, personId, { kind, value, label, isPrimary: primary });
  };
  c.emails.forEach((e, i) =>
    add(
      'email',
      e.value,
      e.label,
      contactKeys({ emails: [e], phones: [], links: [] })[0],
      isNew && i === 0,
    ),
  );
  c.phones.forEach((p, i) =>
    add(
      'phone',
      p.value,
      p.label,
      contactKeys({ emails: [], phones: [p], links: [] })[0],
      isNew && i === 0,
    ),
  );
  for (const l of c.links)
    add(
      linkKind(l.value),
      l.value,
      l.label,
      contactKeys({ emails: [], phones: [], links: [l] })[0],
      false,
    );
  for (const a of c.addresses)
    add('address', a.value, a.label, `address:${normalizeContact('address', a.value)}`, false);

  const person = db.select().from(people).where(eq(people.id, personId)).get()!;
  const patch: PersonPatch = {};
  if (!person.lastName && c.lastName) patch.lastName = c.lastName;
  if (!person.nickname && c.nickname) patch.nickname = c.nickname;
  if (!person.city && c.city) {
    patch.city = c.city;
    if (!person.region) patch.region = c.region;
    if (!person.country) patch.country = c.country;
  }
  if (!person.howWeMet && c.howWeMet) patch.howWeMet = c.howWeMet;
  if (!person.metOn && c.metOn) patch.metOn = c.metOn;
  if (Object.keys(patch).length) updatePerson(db, personId, patch);

  if (c.company) {
    const current = db
      .select({ id: positions.id })
      .from(positions)
      .where(and(eq(positions.personId, personId), sql`${positions.endedOn} is null`))
      .get();
    if (!current) addPosition(db, personId, { company: c.company, title: c.title });
  }
  if (c.birthday) {
    const hasBirthday = db
      .select({ id: importantDates.id })
      .from(importantDates)
      .where(and(eq(importantDates.personId, personId), eq(importantDates.kind, 'birthday')))
      .get();
    if (!hasBirthday) {
      try {
        addImportantDate(db, personId, { kind: 'birthday', ...c.birthday, remindDaysBefore: 0 });
      } catch (err) {
        if (!(err instanceof InputError)) throw err; // a date that doesn't exist: skip it
      }
    }
  }
  if (c.note) {
    const same = db
      .select({ id: notes.id })
      .from(notes)
      .where(and(eq(notes.personId, personId), eq(notes.body, c.note)))
      .get();
    if (!same) createNote(db, { body: c.note, personId });
  }
  if (c.groups.length) addPersonTags(db, [personId], c.groups);

  for (const f of c.custom ?? []) {
    const field = findField(db, f.name);
    const id = field?.id ?? createField(db, f);
    if (getFieldValue(db, personId, id) !== null) continue;
    try {
      setFieldValue(db, personId, id, f.value);
    } catch (err) {
      // The field changed its kind since the file was read: keep it as a note.
      if (!(err instanceof InputError)) throw err;
      createNote(db, { body: `${f.name}: ${f.value}`, personId });
    }
  }

  const circleName = clean(c.circle);
  if (circleName) {
    const circle = db
      .select({ id: circles.id })
      .from(circles)
      .where(sql`${circles.name} = ${circleName} collate nocase`)
      .get();
    if (!circle) addPersonTags(db, [personId], [circleName]);
    else if (!person.circleId) setPersonCircle(db, personId, circle.id);
  }
  if (c.lastContact && parseDay(c.lastContact)) {
    // Noon, so it's that day wherever it's read. Only if it's news.
    const at = new Date(`${c.lastContact}T12:00:00`);
    if (
      at.getTime() <= Date.now() &&
      !(person.lastTouchAt && +person.lastTouchAt >= +startOfDay(c.lastContact))
    )
      dropEvents(db, 'touch.logged', [
        logTouch(db, {
          personIds: [personId],
          kind: 'other',
          occurredAt: at,
          body: 'Last in touch, from an import.',
        }),
      ]);
  }
}

/**
 * Keep imported history away from rules and webhooks: "when I log a touch"
 * is about today, not a thousand conversations from last year. Call it in
 * the transaction that logged them, before the rules can see them.
 */
export function dropEvents(
  db: Database,
  type: 'touch.logged' | 'note.created',
  ids: string[],
): void {
  if (!ids.length || !db.select({ seq: events.seq }).from(events).limit(1).get()) return;
  for (let i = 0; i < ids.length; i += 500)
    db.delete(events)
      .where(and(eq(events.type, type), inArray(events.subjectId, ids.slice(i, i + 500))))
      .run();
}

/**
 * Bring in contacts from another app, in one transaction: all or nothing.
 * Everyone touched gets `tag` (e.g. "Imported from LinkedIn") so the batch
 * is easy to find, review or bulk-edit afterwards.
 */
export function importContacts(
  db: Database,
  items: ImportItem[],
  opts: { source: string; tag?: string | null; circleId?: string | null },
): ImportResult {
  const result: ImportResult = { created: [], updated: [] };
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    for (const { contact: c, mergeIntoId } of items) {
      const firstName = clean(c.firstName);
      if (!firstName) continue;
      let id = mergeIntoId
        ? t.select({ id: people.id }).from(people).where(eq(people.id, mergeIntoId)).get()?.id
        : undefined;
      if (id) {
        fillFromImport(t, id, c, false);
        result.updated.push(id);
      } else {
        id = t
          .insert(people)
          .values({
            firstName,
            lastName: clean(c.lastName),
            nickname: clean(c.nickname),
            city: clean(c.city),
            region: clean(c.region),
            country: clean(c.country),
            howWeMet: clean(c.howWeMet),
            metOn: clean(c.metOn),
            circleId: clean(opts.circleId),
            source: opts.source,
          })
          .returning({ id: people.id })
          .get().id;
        fillFromImport(t, id, c, true);
        result.created.push(id);
      }
      if (clean(opts.tag)) addPersonTags(t, [id], [opts.tag!]);
    }
  });
  return result;
}

// ─── Merge duplicates ─────────────────────────────────────────────────────────

/** The fields you choose between when merging; lists (emails, notes…) are combined. */
export const MERGE_FIELDS = [
  'firstName',
  'lastName',
  'nickname',
  'summary',
  'howWeMet',
  'metOn',
  'introducedById',
  'city',
  'region',
  'country',
  'timeZone',
  'circleId',
  'cadenceDays',
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

/**
 * Fold `dropId` into `keepId` and delete `dropId`. Details, jobs, dates,
 * notes, touches, talking points, reminders, tags and relationships all move
 * over (without making copies of what both had); mentions of the dropped
 * person in any note now point at the kept one. For each field in `take`,
 * the dropped person's value wins; for the rest, the kept person's value
 * wins unless it's empty.
 */
export function mergePeople(
  db: Database,
  keepId: string,
  dropId: string,
  take: Partial<Record<MergeField, 'keep' | 'drop'>> = {},
): void {
  if (keepId === dropId) throw new InputError('Pick two different people.');
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const keep = t.select().from(people).where(eq(people.id, keepId)).get();
    const drop = t.select().from(people).where(eq(people.id, dropId)).get();
    if (!keep || !drop) throw new InputError('One of them is gone. Reload and try again.');

    // Fields.
    const patch: Record<string, unknown> = {};
    for (const f of MERGE_FIELDS) {
      const k = keep[f];
      const d = drop[f];
      const choice = take[f] ?? (k === null || k === '' ? 'drop' : 'keep');
      if (choice === 'drop' && d !== k) patch[f] = d;
    }
    if (patch.introducedById === keepId) patch.introducedById = null;
    if (drop.starred && !keep.starred) patch.starred = true;
    if (drop.private && !keep.private) patch.private = true;
    if (drop.createdAt < keep.createdAt) patch.createdAt = drop.createdAt;
    if (!keep.photoPath && drop.photoPath) patch.photoPath = drop.photoPath;
    if (!keep.timeZone && drop.timeZone) patch.timeZone = drop.timeZone;
    if (keep.latitude == null && drop.latitude != null) {
      patch.latitude = drop.latitude;
      patch.longitude = drop.longitude;
    }
    if (patch.firstName !== undefined && !clean(patch.firstName as string)) delete patch.firstName;
    if (Object.keys(patch).length) t.update(people).set(patch).where(eq(people.id, keepId)).run();

    // Contact details: move the ones the kept person doesn't have.
    const have = existingKeys(t, keepId);
    const theirs = t.select().from(contactMethods).where(eq(contactMethods.personId, dropId)).all();
    for (const cm of theirs) {
      const key =
        cm.kind === 'email'
          ? contactKeys({ emails: [cm], phones: [], links: [] })[0]
          : cm.kind === 'phone'
            ? contactKeys({ emails: [], phones: [cm], links: [] })[0]
            : cm.kind === 'url' || cm.kind === 'social'
              ? contactKeys({ emails: [], phones: [], links: [cm] })[0]
              : `${cm.kind}:${normalizeContact(cm.kind, cm.value)}`;
      if (key && have.has(key)) continue;
      if (key) have.add(key);
      t.update(contactMethods)
        .set({ personId: keepId, isPrimary: false })
        .where(eq(contactMethods.id, cm.id))
        .run();
    }

    // Jobs: skip a job at the same company with the same title.
    const keptJobs = t.select().from(positions).where(eq(positions.personId, keepId)).all();
    for (const pos of t.select().from(positions).where(eq(positions.personId, dropId)).all()) {
      const dup = keptJobs.some(
        (k) => k.companyId === pos.companyId && (k.title ?? '') === (pos.title ?? ''),
      );
      if (!dup) t.update(positions).set({ personId: keepId }).where(eq(positions.id, pos.id)).run();
    }

    // Custom fields: theirs fill the gaps.
    mergeFieldValues(t, keepId, dropId);

    // Dates: skip the same kind on the same day.
    const keptDates = t
      .select()
      .from(importantDates)
      .where(eq(importantDates.personId, keepId))
      .all();
    for (const d of t
      .select()
      .from(importantDates)
      .where(eq(importantDates.personId, dropId))
      .all()) {
      const dup = keptDates.some(
        (k) =>
          k.kind === d.kind &&
          k.month === d.month &&
          k.day === d.day &&
          (k.kind !== 'other' || k.label === d.label),
      );
      if (!dup)
        t.update(importantDates).set({ personId: keepId }).where(eq(importantDates.id, d.id)).run();
    }

    // Relationships, from both sides. Drop ones that would point at themselves.
    t.update(relationships)
      .set({ personId: keepId })
      .where(eq(relationships.personId, dropId))
      .run();
    t.update(relationships)
      .set({ relatedPersonId: keepId })
      .where(eq(relationships.relatedPersonId, dropId))
      .run();
    t.delete(relationships)
      .where(and(eq(relationships.personId, keepId), eq(relationships.relatedPersonId, keepId)))
      .run();
    t.update(people)
      .set({ introducedById: keepId })
      .where(and(eq(people.introducedById, dropId), sql`${people.id} <> ${keepId}`))
      .run();

    // Activity and things to do.
    for (const tp of t.select().from(touchPeople).where(eq(touchPeople.personId, dropId)).all()) {
      t.insert(touchPeople)
        .values({ touchId: tp.touchId, personId: keepId })
        .onConflictDoNothing()
        .run();
    }
    t.delete(touchPeople).where(eq(touchPeople.personId, dropId)).run();
    for (const ep of t.select().from(emailPeople).where(eq(emailPeople.personId, dropId)).all()) {
      t.insert(emailPeople)
        .values({ emailId: ep.emailId, personId: keepId, role: ep.role })
        .onConflictDoNothing()
        .run();
    }
    t.delete(emailPeople).where(eq(emailPeople.personId, dropId)).run();
    t.update(talkingPoints)
      .set({ personId: keepId })
      .where(eq(talkingPoints.personId, dropId))
      .run();
    t.update(reminders).set({ personId: keepId }).where(eq(reminders.personId, dropId)).run();
    for (const pt of t.select().from(personTags).where(eq(personTags.personId, dropId)).all()) {
      t.insert(personTags)
        .values({ personId: keepId, tagId: pt.tagId })
        .onConflictDoNothing()
        .run();
    }

    // Files on them (the ones on their notes move with the notes).
    t.update(files).set({ personId: keepId }).where(eq(files.personId, dropId)).run();

    // Notes about them, and notes that mention them.
    t.update(notes).set({ personId: keepId }).where(eq(notes.personId, dropId)).run();
    const mentioning = t
      .select({ noteId: noteMentions.noteId })
      .from(noteMentions)
      .where(eq(noteMentions.personId, dropId))
      .all()
      .map((r) => r.noteId);
    const subjectNotes = t
      .select({ id: notes.id })
      .from(notes)
      .where(eq(notes.personId, keepId))
      .all();
    for (const noteId of new Set([...mentioning, ...subjectNotes.map((n) => n.id)])) {
      const note = t.select().from(notes).where(eq(notes.id, noteId)).get();
      if (!note) continue;
      const body = note.body.split(`](${dropId})`).join(`](${keepId})`);
      if (body !== note.body) t.update(notes).set({ body }).where(eq(notes.id, noteId)).run();
      syncMentions(t, noteId, body, note);
    }

    // Links to Apple Contacts and pending suggestions follow the person you keep.
    t.update(externalLinks)
      .set({ personId: keepId })
      .where(eq(externalLinks.personId, dropId))
      .run();
    t.update(openLoops).set({ personId: keepId }).where(eq(openLoops.personId, dropId)).run();
    t.update(syncSuggestions)
      .set({ personId: keepId })
      .where(eq(syncSuggestions.personId, dropId))
      .run();

    t.delete(people).where(eq(people.id, dropId)).run();
    refreshLastTouch(t, [keepId]);
  });
}

const DISMISSED_KEY = 'duplicates.dismissed';

/** Pairs you said aren't the same person, as `a|b` keys (sorted ids). */
export function dismissedDuplicatePairs(db: Database): Set<string> {
  const row = db.select().from(appSettings).where(eq(appSettings.key, DISMISSED_KEY)).get();
  return new Set(Array.isArray(row?.value) ? (row.value as string[]) : []);
}

export function dismissDuplicate(db: Database, a: string, b: string): void {
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  const all = [...dismissedDuplicatePairs(db), key];
  db.insert(appSettings)
    .values({ key: DISMISSED_KEY, value: [...new Set(all)] })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: [...new Set(all)] } })
    .run();
}

// ─── Bulk edit ────────────────────────────────────────────────────────────────

export type BulkEdit =
  | { kind: 'addTag'; tag: string }
  | { kind: 'removeTag'; tag: string }
  | { kind: 'setCircle'; circleId: string | null }
  | { kind: 'setCity'; city: string | null }
  | { kind: 'star'; value: boolean }
  | { kind: 'archive'; value: boolean }
  | { kind: 'trash' }
  | { kind: 'restore' };

/** One change to many people at once, in one transaction. Returns how many it touched. */
export function bulkEditPeople(db: Database, ids: string[], edit: BulkEdit): number {
  const personIds = [...new Set(ids.filter(Boolean))];
  if (personIds.length === 0) throw new InputError('Select someone first.');
  if (personIds.length > 5000) throw new InputError('That’s too many at once. Narrow the list.');
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const where = inArray(people.id, personIds);
    switch (edit.kind) {
      case 'addTag':
        if (!clean(edit.tag)) throw new InputError('Name the tag.');
        addPersonTags(t, personIds, [edit.tag]);
        break;
      case 'removeTag': {
        const tag = t
          .select({ id: tags.id })
          .from(tags)
          .where(sql`${tags.name} = ${edit.tag.trim()} collate nocase`)
          .get();
        if (tag)
          t.delete(personTags)
            .where(and(eq(personTags.tagId, tag.id), inArray(personTags.personId, personIds)))
            .run();
        break;
      }
      case 'setCircle':
        t.update(people)
          .set({ circleId: clean(edit.circleId) })
          .where(where)
          .run();
        break;
      case 'setCity':
        t.update(people)
          .set({ city: clean(edit.city) })
          .where(where)
          .run();
        break;
      case 'star':
        t.update(people).set({ starred: edit.value }).where(where).run();
        break;
      case 'archive':
        t.update(people)
          .set({ archivedAt: edit.value ? new Date() : null })
          .where(where)
          .run();
        break;
      case 'trash':
        t.update(people).set({ deletedAt: new Date() }).where(where).run();
        break;
      case 'restore':
        t.update(people).set({ deletedAt: null }).where(where).run();
        break;
    }
  });
  return personIds.length;
}
