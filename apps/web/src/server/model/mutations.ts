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
  eq,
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
  tags,
  talkingPoints,
  touchPeople,
  touches,
  type Database,
  type NewPerson,
} from '@crm/db';
import {
  domainOf,
  isValidMonthDay,
  nextRepeat,
  normalizeContact,
  parseDay,
  parseMentions,
  type ContactKind,
  type RelationshipKind,
} from '@crm/core';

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

/** Replace someone's tags with these names, creating tags that don't exist yet. */
export function setPersonTags(db: Database, personId: string, names: string[]): void {
  const wanted = [
    ...new Map(
      names
        .map((n) => n.trim())
        .filter(Boolean)
        .map((n) => [n.toLowerCase(), n]),
    ).values(),
  ];
  db.transaction((tx) => {
    const ids = wanted.map((name) => {
      const found = tx
        .select({ id: tags.id })
        .from(tags)
        .where(sql`${tags.name} = ${name} collate nocase`)
        .get();
      return found?.id ?? tx.insert(tags).values({ name }).returning({ id: tags.id }).get().id;
    });
    tx.delete(personTags).where(eq(personTags.personId, personId)).run();
    for (const tagId of ids) tx.insert(personTags).values({ personId, tagId }).run();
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
