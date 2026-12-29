/**
 * Data that flows in by itself: Apple Contacts and the calendar from the Mac
 * app, and Google Contacts (server/google). The Mac app reads them (with the owner's permission) and posts
 * them to `/api/local/contacts/sync` and `/api/local/calendar/sync`; this file
 * turns what it sends into suggestions in a review queue (`sync_suggestions`).
 * Nothing about a person changes until a suggestion is accepted, except
 * meetings when auto-logging is on.
 */
import { createHash } from 'node:crypto';
import {
  and,
  contactMethods,
  desc,
  eq,
  externalLinks,
  getSetting,
  gte,
  inArray,
  isNull,
  lte,
  people,
  positions,
  importantDates,
  setSetting,
  sql,
  syncSuggestions,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { contactKeys, fullName, normalizeContact, type ImportedContact } from '@crm/core';
import { importContacts, InputError, logTouch, type TouchKind } from './mutations';
import { planImportContacts } from './imports';
import { applyJobChange, type AppliedJobChange, type JobChangePayload } from './job-radar';

export const CONTACTS_SOURCE = 'apple-contacts';
export const GOOGLE_SOURCE = 'google-contacts';
export type ContactsSource = typeof CONTACTS_SOURCE | typeof GOOGLE_SOURCE;
const isContactsSource = (s: string): s is ContactsSource =>
  s === CONTACTS_SOURCE || s === GOOGLE_SOURCE;
export const CALENDAR_SOURCE = 'calendar';

export type SuggestionKind =
  'contact_new' | 'contact_update' | 'meeting' | 'transcript' | 'job_change' | 'capture';

/** One card from an address book: the import shape plus the card's id there. */
export type SyncedContact = ImportedContact & { id: string };
export type AppleContact = SyncedContact;

export interface CalendarAttendee {
  name?: string | null;
  email?: string | null;
  /** This is the Mac's owner. */
  me?: boolean;
  status?: 'accepted' | 'declined' | 'tentative' | 'pending' | 'unknown' | null;
}

export interface CalendarEvent {
  /** Stable across syncs; a repeating event's occurrences need their own (id + start). */
  id: string;
  title: string;
  /** ISO instants. */
  start: string;
  end: string;
  allDay?: boolean;
  location?: string | null;
  url?: string | null;
  calendar?: string | null;
  attendees: CalendarAttendee[];
}

export interface MeetingPayload {
  title: string;
  start: string;
  end: string;
  location: string | null;
  calendar: string | null;
  kind: TouchKind;
  people: { id: string; name: string }[];
  /** Attendees who aren't in the CRM (not counting you). */
  others: number;
}

export interface SyncSettings {
  /** Log matched meetings as touches straight away instead of asking. */
  autoLogMeetings: boolean;
  /** Skip meetings with more attendees than this (all-hands, webinars). */
  maxAttendees: number;
}

export interface SyncRun {
  at: string;
  seen: number;
  pending: number;
}

const SETTINGS_KEY = 'sync.settings';
const LAST_KEY = {
  contacts: 'sync.contacts.last',
  google: 'sync.google.last',
  calendar: 'sync.calendar.last',
} as const;
export const DEFAULT_SYNC_SETTINGS: SyncSettings = { autoLogMeetings: false, maxAttendees: 12 };

export function syncSettings(db: Database): SyncSettings {
  return {
    ...DEFAULT_SYNC_SETTINGS,
    ...(getSetting<Partial<SyncSettings>>(db, SETTINGS_KEY) ?? {}),
  };
}

export function saveSyncSettings(db: Database, patch: Partial<SyncSettings>): SyncSettings {
  const next = { ...syncSettings(db) };
  if (typeof patch.autoLogMeetings === 'boolean') next.autoLogMeetings = patch.autoLogMeetings;
  if (patch.maxAttendees !== undefined) {
    if (!Number.isInteger(patch.maxAttendees) || patch.maxAttendees < 2 || patch.maxAttendees > 200)
      throw new InputError('Pick between 2 and 200 people.');
    next.maxAttendees = patch.maxAttendees;
  }
  setSetting(db, SETTINGS_KEY, next);
  return next;
}

export const hash = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

// ─── Writing suggestions ──────────────────────────────────────────────────────

export interface Upsert {
  kind: SuggestionKind;
  source: string;
  externalId: string;
  personId: string | null;
  payload: unknown;
  fingerprint: string;
  occurredAt?: Date | null;
}

/**
 * Add or refresh one suggestion. A row the owner already dealt with stays
 * dealt with, except when a contact's details changed since: a number added
 * to their card after you filled them in, or dismissed them, is news. Returns true when the row is pending afterwards
 * and wasn't, or its content changed.
 */
export function upsertSuggestion(db: Database, s: Upsert): boolean {
  const row = db
    .select()
    .from(syncSuggestions)
    .where(and(eq(syncSuggestions.source, s.source), eq(syncSuggestions.externalId, s.externalId)))
    .get();
  if (!row) {
    db.insert(syncSuggestions)
      .values({ ...s, occurredAt: s.occurredAt ?? null, status: 'pending' })
      .run();
    return true;
  }
  if (row.fingerprint === s.fingerprint && row.kind === s.kind) return false;
  if (row.status === 'accepted' && s.kind !== 'contact_update') return false;
  if (row.status === 'dismissed' && (s.kind !== 'contact_update' || row.kind !== s.kind))
    return false;
  db.update(syncSuggestions)
    .set({
      kind: s.kind,
      personId: s.personId,
      payload: s.payload,
      fingerprint: s.fingerprint,
      occurredAt: s.occurredAt ?? null,
      status: 'pending',
      resolvedAt: null,
    })
    .where(eq(syncSuggestions.id, row.id))
    .run();
  return true;
}

function dropPending(db: Database, source: string, externalId: string): void {
  db.delete(syncSuggestions)
    .where(
      and(
        eq(syncSuggestions.source, source),
        eq(syncSuggestions.externalId, externalId),
        eq(syncSuggestions.status, 'pending'),
      ),
    )
    .run();
}

function countPending(db: Database, kinds: SuggestionKind[]): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(syncSuggestions)
      .where(and(eq(syncSuggestions.status, 'pending'), inArray(syncSuggestions.kind, kinds)))
      .get()?.n ?? 0
  );
}

// ─── Apple Contacts ───────────────────────────────────────────────────────────

/** Keep only what the import fills in that the Mac can read. */
function tidyContact(c: SyncedContact, extras: boolean): ImportedContact {
  const details = (list: unknown) =>
    (Array.isArray(list) ? list : [])
      .filter((d) => d && typeof d.value === 'string' && d.value.trim())
      .map((d) => ({ value: String(d.value).trim(), label: clean(d.label) }));
  const b = c.birthday;
  return {
    firstName: clean(c.firstName) ?? '',
    lastName: clean(c.lastName),
    nickname: clean(c.nickname),
    company: clean(c.company),
    title: clean(c.title),
    emails: details(c.emails),
    phones: details(c.phones),
    links: details(c.links),
    addresses: details(c.addresses),
    city: clean(c.city),
    region: clean(c.region),
    country: clean(c.country),
    birthday:
      b && Number.isInteger(b.month) && Number.isInteger(b.day)
        ? { month: b.month, day: b.day, year: Number.isInteger(b.year) ? b.year : null }
        : null,
    // Google sends its notes and labels; the Mac isn't allowed to read notes.
    note: extras ? clean(c.note) : null,
    howWeMet: null,
    metOn: null,
    groups: extras && Array.isArray(c.groups) ? c.groups.filter((g) => typeof g === 'string') : [],
  };
}

/**
 * What a contact card has that the person here lacks, in the import shape
 * (so accepting it is `importContacts` with `mergeIntoId`). Null when the
 * person already has everything. Mirrors what `fillFromImport` would add.
 */
export function missingDetails(
  db: Database,
  personId: string,
  c: ImportedContact,
): ImportedContact | null {
  const person = db.select().from(people).where(eq(people.id, personId)).get();
  if (!person) return null;
  const rows = db
    .select({ kind: contactMethods.kind, value: contactMethods.value })
    .from(contactMethods)
    .where(eq(contactMethods.personId, personId))
    .all();
  const one = (kind: string) =>
    rows.filter((r) => r.kind === kind).map((r) => ({ value: r.value, label: null }));
  const have = new Set(
    contactKeys({
      emails: one('email'),
      phones: one('phone'),
      links: [...one('url'), ...one('social')],
    }),
  );
  for (const r of rows)
    if (r.kind === 'address') have.add(`address:${normalizeContact('address', r.value)}`);
  const fresh = <T extends { value: string }>(list: T[], key: (d: T) => string | undefined) =>
    list.filter((d) => {
      const k = key(d);
      if (!k || have.has(k)) return false;
      have.add(k);
      return true;
    });

  const out: ImportedContact = {
    ...c,
    firstName: person.firstName,
    lastName: !person.lastName ? c.lastName : null,
    nickname: !person.nickname ? c.nickname : null,
    emails: fresh(c.emails, (e) => contactKeys({ emails: [e], phones: [], links: [] })[0]),
    phones: fresh(c.phones, (p) => contactKeys({ emails: [], phones: [p], links: [] })[0]),
    links: fresh(c.links, (l) => contactKeys({ emails: [], phones: [], links: [l] })[0]),
    addresses: fresh(c.addresses, (a) => `address:${normalizeContact('address', a.value)}`),
    city: !person.city ? c.city : null,
    region: !person.city && !person.region ? c.region : null,
    country: !person.city && !person.country ? c.country : null,
    company: null,
    title: null,
    birthday: null,
    note: null,
    howWeMet: null,
    metOn: null,
    groups: [],
  };
  if (c.company) {
    const current = db
      .select({ id: positions.id })
      .from(positions)
      .where(and(eq(positions.personId, personId), sql`${positions.endedOn} is null`))
      .get();
    if (!current) {
      out.company = c.company;
      out.title = c.title;
    }
  }
  if (c.birthday) {
    const has = db
      .select({ id: importantDates.id })
      .from(importantDates)
      .where(and(eq(importantDates.personId, personId), eq(importantDates.kind, 'birthday')))
      .get();
    if (!has) out.birthday = c.birthday;
  }
  const empty =
    !out.lastName &&
    !out.nickname &&
    !out.city &&
    !out.company &&
    !out.birthday &&
    out.emails.length + out.phones.length + out.links.length + out.addresses.length === 0;
  return empty ? null : out;
}

export interface ContactsSyncResult {
  seen: number;
  linked: number;
  changed: number;
  pending: number;
}

/**
 * Take everyone in an address book. Someone who shares an email, phone or profile with
 * a person here is linked to them at once (that changes nothing you see);
 * then anything their card has that the person lacks becomes a "fill in"
 * suggestion. Everyone else becomes an "add" suggestion. With `complete`, the
 * list is everything in there, so pending suggestions for cards that are
 * gone are dropped. Nothing is ever deleted here because it left the address book.
 */
export function syncContacts(
  db: Database,
  source: ContactsSource,
  input: SyncedContact[],
  opts: { complete?: boolean; now?: Date } = {},
): ContactsSyncResult {
  const result: ContactsSyncResult = { seen: 0, linked: 0, changed: 0, pending: 0 };
  const seenIds = new Set<string>();
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const links = new Map(
      t
        .select()
        .from(externalLinks)
        .where(eq(externalLinks.source, source))
        .all()
        .map((l) => [l.externalId, l]),
    );
    const live = new Set(
      t
        .select({ id: people.id })
        .from(people)
        .where(isNull(people.deletedAt))
        .all()
        .map((p) => p.id),
    );
    const contacts = input
      .filter((c) => c && typeof c.id === 'string' && c.id)
      .map((c) => ({ id: c.id, raw: hash(c), contact: tidyContact(c, source === GOOGLE_SOURCE) }))
      .filter((c) => c.contact.firstName);

    const unlinked = contacts.filter((c) => !links.has(c.id));
    const plans = new Map(
      planImportContacts(
        t,
        unlinked.map((c) => c.contact),
      ).map((row, i) => [unlinked[i]!.id, row]),
    );

    for (const { id, raw, contact } of contacts) {
      result.seen++;
      seenIds.add(id);
      let link = links.get(id);
      const plan = plans.get(id);
      if (!link && plan?.match?.why === 'detail') {
        link = t
          .insert(externalLinks)
          .values({ source, externalId: id, personId: plan.match.id })
          .returning()
          .get();
        links.set(id, link);
        result.linked++;
      }

      if (link) {
        if (link.fingerprint === raw) continue;
        const personId = link.personId;
        if (!personId) {
          dropPending(t, source, id); // you said not to bring this one in
        } else if (live.has(personId)) {
          const missing = missingDetails(t, personId, contact);
          if (!missing) dropPending(t, source, id);
          else if (
            upsertSuggestion(t, {
              kind: 'contact_update',
              source,
              externalId: id,
              personId,
              payload: missing,
              fingerprint: hash(missing),
            })
          )
            result.changed++;
        } else continue; // in the trash: leave it be until it's restored or purged
        t.update(externalLinks)
          .set({ fingerprint: raw })
          .where(eq(externalLinks.id, link.id))
          .run();
        continue;
      }

      if (plan?.match?.why === 'name') {
        // Same full name only: ask, don't link.
        const missing = missingDetails(t, plan.match.id, contact);
        if (
          missing &&
          upsertSuggestion(t, {
            kind: 'contact_update',
            source,
            externalId: id,
            personId: plan.match.id,
            payload: { ...missing, sameNameOnly: true },
            fingerprint: hash(missing),
          })
        )
          result.changed++;
        continue;
      }

      if (
        upsertSuggestion(t, {
          kind: 'contact_new',
          source,
          externalId: id,
          personId: null,
          payload: contact,
          fingerprint: raw,
        })
      )
        result.changed++;
    }

    if (opts.complete) {
      const pending = t
        .select({ id: syncSuggestions.id, externalId: syncSuggestions.externalId })
        .from(syncSuggestions)
        .where(and(eq(syncSuggestions.source, source), eq(syncSuggestions.status, 'pending')))
        .all()
        .filter((s) => !seenIds.has(s.externalId))
        .map((s) => s.id);
      if (pending.length)
        t.delete(syncSuggestions).where(inArray(syncSuggestions.id, pending)).run();
    }
    result.pending = countPending(t, ['contact_new', 'contact_update']);
  });
  // `setSetting` writes through the raw connection, so it goes after the transaction.
  setSetting(db, source === GOOGLE_SOURCE ? LAST_KEY.google : LAST_KEY.contacts, {
    at: (opts.now ?? new Date()).toISOString(),
    seen: result.seen,
    pending: result.pending,
  } satisfies SyncRun);
  return result;
}

export const syncAppleContacts = (
  db: Database,
  input: AppleContact[],
  opts: { complete?: boolean; now?: Date } = {},
): ContactsSyncResult => syncContacts(db, CONTACTS_SOURCE, input, opts);

// ─── Calendar ─────────────────────────────────────────────────────────────────

const VIDEO =
  /zoom\.us|meet\.google|teams\.microsoft|teams\.live|webex|facetime|whereby|around\.co/i;

export interface CalendarSyncResult {
  seen: number;
  matched: number;
  changed: number;
  logged: number;
  pending: number;
}

/**
 * Take the Mac's recent calendar events. A past, timed event that people you
 * have went to (and you didn't decline) becomes a "log this meeting"
 * suggestion, or a touch straight away with auto-logging on. Skips all-day
 * events, big meetings, and ones you already logged a touch for that day.
 */
export function syncCalendar(
  db: Database,
  events: CalendarEvent[],
  opts: { now?: Date; from?: Date | null; to?: Date | null } = {},
): CalendarSyncResult {
  const now = opts.now ?? new Date();
  const settings = syncSettings(db);
  const result: CalendarSyncResult = { seen: 0, matched: 0, changed: 0, logged: 0, pending: 0 };

  const byEmail = new Map<string, { id: string; name: string }>();
  for (const r of db
    .select({
      value: contactMethods.value,
      personId: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
    })
    .from(contactMethods)
    .innerJoin(people, eq(people.id, contactMethods.personId))
    .where(and(eq(contactMethods.kind, 'email'), isNull(people.deletedAt)))
    .all()) {
    const key = normalizeContact('email', r.value);
    if (key && !byEmail.has(key)) byEmail.set(key, { id: r.personId, name: fullName(r) });
  }

  const seenIds = new Set<string>();
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    for (const e of events) {
      if (!e || typeof e.id !== 'string' || !e.id) continue;
      result.seen++;
      seenIds.add(e.id);
      const start = new Date(e.start);
      const end = new Date(e.end);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
      if (e.allDay || end > now) continue;
      const attendees = Array.isArray(e.attendees) ? e.attendees : [];
      if (attendees.some((a) => a.me && a.status === 'declined')) {
        dropPending(t, CALENDAR_SOURCE, e.id);
        continue;
      }
      const guests = attendees.filter((a) => !a.me);
      if (guests.length === 0 || guests.length > settings.maxAttendees) continue;
      const found = new Map<string, { id: string; name: string }>();
      let others = 0;
      for (const a of guests) {
        if (a.status === 'declined') continue;
        const key = a.email ? normalizeContact('email', a.email) : null;
        const person = key ? byEmail.get(key) : undefined;
        if (person) found.set(person.id, person);
        else others++;
      }
      if (found.size === 0) {
        dropPending(t, CALENDAR_SOURCE, e.id);
        continue;
      }
      result.matched++;
      const ids = [...found.keys()];

      const existing = t
        .select({ id: syncSuggestions.id })
        .from(syncSuggestions)
        .where(
          and(eq(syncSuggestions.source, CALENDAR_SOURCE), eq(syncSuggestions.externalId, e.id)),
        )
        .get();
      if (!existing && alreadyLogged(t, ids, start, end)) continue;

      const payload: MeetingPayload = {
        title: clean(e.title) ?? 'Meeting',
        start: start.toISOString(),
        end: end.toISOString(),
        location: clean(e.location),
        calendar: clean(e.calendar),
        kind: VIDEO.test(`${e.location ?? ''} ${e.url ?? ''}`) ? 'video' : 'meet',
        people: [...found.values()],
        others,
      };
      const fingerprint = hash([payload.title, payload.start, ids.sort()]);
      if (!existing && settings.autoLogMeetings) {
        const touchId = logTouch(t, {
          personIds: ids,
          kind: payload.kind,
          occurredAt: start,
          body: payload.title,
        });
        t.insert(syncSuggestions)
          .values({
            kind: 'meeting',
            source: CALENDAR_SOURCE,
            externalId: e.id,
            personId: ids[0]!,
            payload,
            fingerprint,
            occurredAt: start,
            status: 'accepted',
            resolvedAt: now,
            touchId,
          })
          .run();
        result.logged++;
        continue;
      }
      if (
        upsertSuggestion(t, {
          kind: 'meeting',
          source: CALENDAR_SOURCE,
          externalId: e.id,
          personId: ids[0]!,
          payload,
          fingerprint,
          occurredAt: start,
        })
      )
        result.changed++;
    }
    // With the window it read, a pending meeting in it that's gone (moved,
    // cancelled, or you were taken off it) is dropped.
    if (opts.from && opts.to) {
      const gone = t
        .select({ id: syncSuggestions.id, externalId: syncSuggestions.externalId })
        .from(syncSuggestions)
        .where(
          and(
            eq(syncSuggestions.source, CALENDAR_SOURCE),
            eq(syncSuggestions.status, 'pending'),
            gte(syncSuggestions.occurredAt, opts.from),
            lte(syncSuggestions.occurredAt, opts.to),
          ),
        )
        .all()
        .filter((s) => !seenIds.has(s.externalId))
        .map((s) => s.id);
      if (gone.length) t.delete(syncSuggestions).where(inArray(syncSuggestions.id, gone)).run();
    }
    result.pending = countPending(t, ['meeting']);
  });
  setSetting(db, LAST_KEY.calendar, {
    at: now.toISOString(),
    seen: result.seen,
    pending: result.pending,
  } satisfies SyncRun);
  return result;
}

/** A touch with any of these people within six hours of the meeting. */
function alreadyLogged(db: Database, personIds: string[], start: Date, end: Date): boolean {
  const margin = 6 * 3600_000;
  return !!db
    .select({ id: touches.id })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(
      and(
        inArray(touchPeople.personId, personIds),
        isNull(touches.deletedAt),
        gte(touches.occurredAt, new Date(start.getTime() - margin)),
        lte(touches.occurredAt, new Date(end.getTime() + margin)),
      ),
    )
    .get();
}

// ─── Reading and resolving ────────────────────────────────────────────────────

export interface Suggestion {
  id: string;
  source: string;
  kind: SuggestionKind;
  personId: string | null;
  personName: string | null;
  payload: ImportedContact & { sameNameOnly?: boolean } & Partial<MeetingPayload> &
    Partial<JobChangePayload> & { text?: string };
  occurredAt: Date | null;
  createdAt: Date;
}

export function pendingSuggestions(db: Database, kind?: SuggestionKind): Suggestion[] {
  return db
    .select({
      id: syncSuggestions.id,
      source: syncSuggestions.source,
      kind: syncSuggestions.kind,
      personId: syncSuggestions.personId,
      firstName: people.firstName,
      lastName: people.lastName,
      payload: syncSuggestions.payload,
      occurredAt: syncSuggestions.occurredAt,
      createdAt: syncSuggestions.createdAt,
    })
    .from(syncSuggestions)
    .leftJoin(people, eq(people.id, syncSuggestions.personId))
    .where(
      and(eq(syncSuggestions.status, 'pending'), kind ? eq(syncSuggestions.kind, kind) : undefined),
    )
    .orderBy(desc(syncSuggestions.occurredAt), syncSuggestions.createdAt)
    .all()
    .map(({ firstName, lastName, payload, ...s }) => ({
      ...s,
      personName: firstName ? fullName({ firstName, lastName }) : null,
      payload: payload as Suggestion['payload'],
    }));
}

export function pendingCounts(db: Database): Record<SuggestionKind, number> & { total: number } {
  const rows = db
    .select({ kind: syncSuggestions.kind, n: sql<number>`count(*)` })
    .from(syncSuggestions)
    .where(eq(syncSuggestions.status, 'pending'))
    .groupBy(syncSuggestions.kind)
    .all();
  const out = {
    contact_new: 0,
    contact_update: 0,
    meeting: 0,
    transcript: 0,
    job_change: 0,
    capture: 0,
    total: 0,
  };
  for (const r of rows) {
    out[r.kind] = r.n;
    out.total += r.n;
  }
  return out;
}

export function syncStatus(db: Database) {
  return {
    settings: syncSettings(db),
    contacts: getSetting<SyncRun>(db, LAST_KEY.contacts) ?? null,
    google: getSetting<SyncRun>(db, LAST_KEY.google) ?? null,
    calendar: getSetting<SyncRun>(db, LAST_KEY.calendar) ?? null,
    pending: pendingCounts(db),
  };
}

function linkContact(
  db: Database,
  source: string,
  externalId: string,
  personId: string | null,
): void {
  db.insert(externalLinks)
    .values({ source, externalId, personId, fingerprint: null })
    .onConflictDoUpdate({
      target: [externalLinks.source, externalLinks.externalId],
      set: { personId, fingerprint: null, updatedAt: new Date() },
    })
    .run();
}

/** Whoever here already has one of this contact's emails, phones or profiles. */
function findByDetail(db: Database, c: ImportedContact): string | null {
  for (const key of contactKeys(c)) {
    const [kind, ...rest] = key.split(':');
    const value = rest.join(':');
    const normalized = contactMethods.normalized;
    const row = db
      .select({ id: people.id })
      .from(contactMethods)
      .innerJoin(people, eq(people.id, contactMethods.personId))
      .where(
        and(
          isNull(people.deletedAt),
          kind === 'phone'
            ? and(eq(contactMethods.kind, 'phone'), sql`substr(${normalized}, -10) = ${value}`)
            : and(
                inArray(contactMethods.kind, kind === 'email' ? ['email'] : ['url', 'social']),
                eq(normalized, value),
              ),
        ),
      )
      .get();
    if (row) return row.id;
  }
  return null;
}

/**
 * Do what a suggestion says: add the person, fill in their details, or log
 * the meeting. For a meeting, `personIds` narrows who was there. Returns the
 * person or touch it made or changed.
 */
export function acceptSuggestion(
  db: Database,
  id: string,
  opts: { personIds?: string[]; now?: Date; congrats?: boolean } = {},
): { personId?: string; touchId?: string; jobChange?: AppliedJobChange } | null {
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const s = t.select().from(syncSuggestions).where(eq(syncSuggestions.id, id)).get();
    if (!s || s.status !== 'pending') return null;
    if (s.kind === 'capture') throw new InputError('Save it from the capture box.');
    const done = (patch: { personId?: string | null; touchId?: string | null }) =>
      t
        .update(syncSuggestions)
        .set({ status: 'accepted', resolvedAt: opts.now ?? new Date(), ...patch })
        .where(eq(syncSuggestions.id, id))
        .run();

    if (s.kind === 'transcript') {
      throw new InputError('Open meeting notes to sort them first.');
    }
    if (s.kind === 'meeting') {
      const p = s.payload as MeetingPayload;
      const allowed = new Set(p.people.map((x) => x.id));
      const chosen = (opts.personIds ?? [...allowed]).filter((x) => allowed.has(x));
      const live = chosen.length
        ? t
            .select({ id: people.id })
            .from(people)
            .where(and(inArray(people.id, chosen), isNull(people.deletedAt)))
            .all()
            .map((r) => r.id)
        : [];
      if (!live.length) throw new InputError('Pick who was there.');
      const touchId = logTouch(t, {
        personIds: live,
        kind: p.kind,
        occurredAt: new Date(p.start),
        body: p.title,
      });
      done({ touchId });
      return { touchId };
    }

    if (s.kind === 'job_change') {
      if (!s.personId) throw new InputError('That person is gone.');
      const jobChange = applyJobChange(t, s.personId, s.payload as JobChangePayload, {
        congrats: opts.congrats,
      });
      done({});
      return { personId: s.personId, jobChange };
    }

    const contact = s.payload as ImportedContact & { sameNameOnly?: boolean };
    const { sameNameOnly: _ignored, ...plain } = contact;
    const res = importContacts(
      t,
      [
        {
          contact: plain as ImportedContact,
          // Someone can be in Apple and Google Contacts both: once the first is
          // added, the second fills them in instead of making them twice.
          mergeIntoId:
            s.kind === 'contact_update' ? s.personId : findByDetail(t, plain as ImportedContact),
        },
      ],
      { source: s.source },
    );
    const personId = res.created[0] ?? res.updated[0];
    if (!personId) throw new InputError('That contact has no name to add.');
    linkContact(t, s.source, s.externalId, personId);
    done({ personId });
    return { personId };
  });
}

/** Say no. A dismissed "add" also stops that contact coming back. */
export function dismissSuggestion(db: Database, id: string, opts: { now?: Date } = {}): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const s = t.select().from(syncSuggestions).where(eq(syncSuggestions.id, id)).get();
    if (!s || s.status !== 'pending') return;
    t.update(syncSuggestions)
      .set({ status: 'dismissed', resolvedAt: opts.now ?? new Date() })
      .where(eq(syncSuggestions.id, id))
      .run();
    if (s.kind === 'contact_new') linkContact(t, s.source, s.externalId, null);
  });
}

/** Put a dismissed or accepted suggestion back in the queue (for Undo). */
export function reopenSuggestion(db: Database, id: string): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const s = t.select().from(syncSuggestions).where(eq(syncSuggestions.id, id)).get();
    if (!s) return;
    t.update(syncSuggestions)
      .set({ status: 'pending', resolvedAt: null, touchId: null })
      .where(eq(syncSuggestions.id, id))
      .run();
    if (s.kind === 'contact_new' && isContactsSource(s.source))
      t.delete(externalLinks)
        .where(
          and(
            eq(externalLinks.source, s.source),
            eq(externalLinks.externalId, s.externalId),
            isNull(externalLinks.personId),
          ),
        )
        .run();
  });
}

/** Accept or dismiss every pending suggestion of a kind. Returns how many. */
export function resolveAll(
  db: Database,
  kind: SuggestionKind,
  action: 'accept' | 'dismiss',
): { ids: string[]; failed: number } {
  const ids: string[] = [];
  let failed = 0;
  // One transaction for them all: saving to disk after each took longer than the work.
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    for (const s of pendingSuggestions(t, kind)) {
      try {
        if (action === 'accept') acceptSuggestion(t, s.id);
        else dismissSuggestion(t, s.id);
        ids.push(s.id);
      } catch (err) {
        if (!(err instanceof InputError)) throw err;
        failed++;
      }
    }
  });
  return { ids, failed };
}
