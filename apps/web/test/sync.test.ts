import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  contactMethods,
  createDb,
  eq,
  externalLinks,
  importantDates,
  openSqlite,
  people,
  touchPeople,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { emptyContact } from '@crm/core';
import * as m from '../src/server/model/mutations';
import {
  acceptSuggestion,
  dismissSuggestion,
  pendingCounts,
  pendingSuggestions,
  reopenSuggestion,
  resolveAll,
  saveSyncSettings,
  syncAppleContacts,
  syncCalendar,
  syncStatus,
  type AppleContact,
  type CalendarEvent,
} from '../src/server/model/sync';

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const NOW = new Date('2026-12-15T18:00:00Z');

function card(
  id: string,
  firstName: string,
  lastName: string | null,
  extra: Partial<AppleContact> = {},
): AppleContact {
  return { ...emptyContact(), id, firstName, lastName, ...extra };
}

function personWithEmail(firstName: string, email: string) {
  const id = m.createPerson(db, { firstName, lastName: 'Known' });
  m.addContact(db, id, { kind: 'email', value: email, label: null, isPrimary: true });
  return id;
}

const emailsOf = (id: string) =>
  db
    .select({ value: contactMethods.value })
    .from(contactMethods)
    .where(eq(contactMethods.personId, id))
    .all()
    .map((r) => r.value);

describe('Apple Contacts sync', () => {
  it('suggests new people and changes nothing until accepted', () => {
    const r = syncAppleContacts(db, [
      card('A1', 'Ada', 'Lovelace', { emails: [{ value: 'ada@example.com', label: 'home' }] }),
      card('A2', '', null, { company: 'Acme' }), // a company card: skipped
    ]);
    expect(r).toMatchObject({ seen: 1, changed: 1, pending: 1 });
    expect(db.select().from(people).all()).toHaveLength(0);

    const [s] = pendingSuggestions(db);
    expect(s).toMatchObject({ kind: 'contact_new', personId: null });
    const { personId } = acceptSuggestion(db, s!.id)!;
    const p = db.select().from(people).where(eq(people.id, personId!)).get()!;
    expect(p).toMatchObject({ firstName: 'Ada', lastName: 'Lovelace', source: 'apple-contacts' });
    expect(emailsOf(personId!)).toEqual(['ada@example.com']);

    // The next sync knows it's linked and has nothing more to say.
    const again = syncAppleContacts(db, [
      card('A1', 'Ada', 'Lovelace', { emails: [{ value: 'ada@example.com', label: 'home' }] }),
    ]);
    expect(again).toMatchObject({ changed: 0, pending: 0 });
  });

  it('links on a shared email and suggests only the missing details', () => {
    const id = personWithEmail('Grace', 'grace@navy.mil');
    syncAppleContacts(db, [
      card('G1', 'Grace', 'Hopper', {
        emails: [
          { value: 'GRACE@navy.mil', label: null },
          { value: 'grace@home.org', label: 'home' },
        ],
        phones: [{ value: '+1 555 010 2000', label: 'mobile' }],
        company: 'US Navy',
        title: 'Rear Admiral',
        birthday: { month: 12, day: 9, year: 1906 },
      }),
    ]);
    const link = db.select().from(externalLinks).get()!;
    expect(link).toMatchObject({ externalId: 'G1', personId: id });

    const [s] = pendingSuggestions(db);
    expect(s!.kind).toBe('contact_update');
    expect(s!.personName).toBe('Grace Known');
    expect(s!.payload.emails.map((e) => e.value)).toEqual(['grace@home.org']);
    expect(s!.payload.company).toBe('US Navy');

    acceptSuggestion(db, s!.id);
    expect(emailsOf(id).sort()).toEqual(
      ['grace@home.org', 'grace@navy.mil', '+1 555 010 2000'].sort(),
    );
    expect(
      db.select().from(importantDates).where(eq(importantDates.personId, id)).all(),
    ).toHaveLength(1);
  });

  it('keeps a dismissal until the card gains something new', () => {
    const id = personWithEmail('Linus', 'linus@kernel.org');
    const base = { emails: [{ value: 'linus@kernel.org', label: null }] };
    syncAppleContacts(db, [card('L1', 'Linus', null, { ...base, city: 'Portland' })]);
    dismissSuggestion(db, pendingSuggestions(db)[0]!.id);

    // Same card: nothing. A trivial change that adds nothing new: still nothing.
    expect(
      syncAppleContacts(db, [card('L1', 'Linus', null, { ...base, city: 'Portland' })]).pending,
    ).toBe(0);
    expect(
      syncAppleContacts(db, [
        card('L1', 'Linus', null, { ...base, city: 'Portland', nickname: null, title: 'x' }),
      ]).pending,
    ).toBe(0);
    // A new phone number: ask again.
    const r = syncAppleContacts(db, [
      card('L1', 'Linus', null, {
        ...base,
        city: 'Portland',
        phones: [{ value: '5550001111', label: null }],
      }),
    ]);
    expect(r.pending).toBe(1);
    expect(pendingSuggestions(db)[0]!.personId).toBe(id);
  });

  it('never brings back a dismissed new person, and undo reopens it', () => {
    syncAppleContacts(db, [card('X1', 'Xavier', 'Nobody')]);
    const s = pendingSuggestions(db)[0]!;
    dismissSuggestion(db, s.id);
    syncAppleContacts(db, [
      card('X1', 'Xavier', 'Nobody', { phones: [{ value: '5551234567', label: null }] }),
    ]);
    expect(pendingCounts(db).total).toBe(0);

    reopenSuggestion(db, s.id);
    expect(pendingCounts(db).contact_new).toBe(1);
  });

  it('asks, rather than links, when only the name matches', () => {
    const id = m.createPerson(db, { firstName: 'Margaret', lastName: 'Hamilton' });
    syncAppleContacts(db, [
      card('M1', 'Margaret', 'Hamilton', { emails: [{ value: 'mh@mit.edu', label: null }] }),
    ]);
    expect(db.select().from(externalLinks).all()).toHaveLength(0);
    const s = pendingSuggestions(db)[0]!;
    expect(s).toMatchObject({ kind: 'contact_update', personId: id });
    expect(s.payload.sameNameOnly).toBe(true);
    acceptSuggestion(db, s.id);
    expect(db.select().from(externalLinks).get()).toMatchObject({ externalId: 'M1', personId: id });
    expect(emailsOf(id)).toEqual(['mh@mit.edu']);
  });

  it('drops pending suggestions for cards that left Contacts on a full sync', () => {
    syncAppleContacts(db, [card('A', 'Ann', null), card('B', 'Bob', null)]);
    expect(pendingCounts(db).contact_new).toBe(2);
    syncAppleContacts(db, [card('A', 'Ann', null)], { complete: true });
    expect(pendingSuggestions(db).map((s) => s.payload.firstName)).toEqual(['Ann']);
  });

  it('adds everyone at once', () => {
    syncAppleContacts(db, [card('A', 'Ann', null), card('B', 'Bob', null)]);
    expect(resolveAll(db, 'contact_new', 'accept').ids).toHaveLength(2);
    expect(db.select().from(people).all()).toHaveLength(2);
    expect(syncStatus(db).contacts).toMatchObject({ seen: 2 });
  });

  it('follows a merge to the person you keep', () => {
    const a = personWithEmail('Ann', 'ann@a.com');
    const b = m.createPerson(db, { firstName: 'Annie', lastName: null });
    syncAppleContacts(db, [
      card('A', 'Ann', 'Known', { emails: [{ value: 'ann@a.com', label: null }] }),
    ]);
    m.mergePeople(db, b, a, {});
    expect(db.select().from(externalLinks).get()!.personId).toBe(b);
  });
});

describe('calendar sync', () => {
  const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'E1',
    title: 'Coffee',
    start: '2026-12-14T16:00:00Z',
    end: '2026-12-14T17:00:00Z',
    location: 'Blue Bottle',
    attendees: [
      { email: 'me@me.com', me: true, status: 'accepted' },
      { email: 'Ada@Example.com', name: 'Ada', status: 'accepted' },
      { email: 'stranger@x.com', status: 'accepted' },
    ],
    ...over,
  });

  it('suggests logging a past meeting with people you have', () => {
    const ada = personWithEmail('Ada', 'ada@example.com');
    const r = syncCalendar(db, [event()], { now: NOW });
    expect(r).toMatchObject({ seen: 1, matched: 1, changed: 1, logged: 0, pending: 1 });
    const s = pendingSuggestions(db, 'meeting')[0]!;
    expect(s.payload).toMatchObject({ title: 'Coffee', kind: 'meet', others: 1 });
    expect(s.payload.people).toEqual([{ id: ada, name: 'Ada Known' }]);

    const { touchId } = acceptSuggestion(db, s.id)!;
    const tp = db.select().from(touchPeople).where(eq(touchPeople.touchId, touchId!)).all();
    expect(tp.map((r) => r.personId)).toEqual([ada]);
    expect(db.select().from(people).where(eq(people.id, ada)).get()!.lastTouchAt).toEqual(
      new Date('2026-12-14T16:00:00Z'),
    );
    // Seen again: already handled.
    expect(syncCalendar(db, [event()], { now: NOW }).pending).toBe(0);
  });

  it('skips future, all-day, declined, big and already-logged meetings', () => {
    const ada = personWithEmail('Ada', 'ada@example.com');
    const many = Array.from({ length: 20 }, (_, i) => ({ email: `p${i}@x.com` }));
    syncCalendar(
      db,
      [
        event({ id: 'future', start: '2026-12-16T16:00:00Z', end: '2026-12-16T17:00:00Z' }),
        event({ id: 'allday', allDay: true }),
        event({
          id: 'declined',
          attendees: [{ me: true, status: 'declined' }, { email: 'ada@example.com' }],
        }),
        event({ id: 'big', attendees: [{ email: 'ada@example.com' }, ...many] }),
        event({ id: 'nobody', attendees: [{ email: 'stranger@x.com' }] }),
      ],
      { now: NOW },
    );
    expect(pendingCounts(db).meeting).toBe(0);

    m.logTouch(db, {
      personIds: [ada],
      kind: 'meet',
      occurredAt: new Date('2026-12-14T15:00:00Z'),
    });
    expect(syncCalendar(db, [event()], { now: NOW }).pending).toBe(0);
  });

  it('logs at once with auto-logging, and spots video calls', () => {
    personWithEmail('Ada', 'ada@example.com');
    saveSyncSettings(db, { autoLogMeetings: true });
    const r = syncCalendar(db, [event({ location: 'https://zoom.us/j/123' })], { now: NOW });
    expect(r).toMatchObject({ logged: 1, pending: 0 });
    expect(
      syncCalendar(db, [event({ location: 'https://zoom.us/j/123' })], { now: NOW }).logged,
    ).toBe(0);
  });

  it('lets you log only some of the people', () => {
    const ada = personWithEmail('Ada', 'ada@example.com');
    const bob = personWithEmail('Bob', 'bob@example.com');
    syncCalendar(
      db,
      [event({ attendees: [{ email: 'ada@example.com' }, { email: 'bob@example.com' }] })],
      { now: NOW },
    );
    const s = pendingSuggestions(db, 'meeting')[0]!;
    const { touchId } = acceptSuggestion(db, s.id, { personIds: [bob] })!;
    const tp = db.select().from(touchPeople).where(eq(touchPeople.touchId, touchId!)).all();
    expect(tp.map((r) => r.personId)).toEqual([bob]);
    expect(ada).toBeTruthy();
  });

  it('drops a pending meeting that left the window it read', () => {
    personWithEmail('Ada', 'ada@example.com');
    syncCalendar(db, [event()], { now: NOW });
    expect(pendingCounts(db).meeting).toBe(1);
    const window = { from: new Date('2026-12-01T00:00:00Z'), to: NOW };
    syncCalendar(
      db,
      [event({ id: 'E1-moved', start: '2026-12-14T18:00:00Z', end: '2026-12-14T19:00:00Z' })],
      {
        now: NOW,
        ...window,
      },
    );
    expect(pendingSuggestions(db, 'meeting').map((s) => s.payload.start)).toEqual([
      '2026-12-14T18:00:00.000Z',
    ]);
  });

  it('checks its settings', () => {
    expect(() => saveSyncSettings(db, { maxAttendees: 1 })).toThrow(m.InputError);
    expect(saveSyncSettings(db, { maxAttendees: 30 }).maxAttendees).toBe(30);
  });
});
