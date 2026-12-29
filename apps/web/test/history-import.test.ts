import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  createDb,
  eq,
  events,
  notes,
  openSqlite,
  people,
  personTags,
  rules,
  tags,
  touches,
  touchPeople,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { emptyContact, nameKey, type ChatDay, type HistoryItem } from '@crm/core';
import * as m from '../src/server/model/mutations';
import {
  importChats,
  importHistory,
  matchPeople,
  undoHistoryImport,
} from '../src/server/model/history-import';
import { planImportContacts } from '../src/server/model/imports';
import {
  createField,
  fieldsForPerson,
  listFields,
  setFieldValue,
} from '../src/server/model/fields';

const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const now = new Date('2026-06-15T12:00:00');
const day = (d: string, patch: Partial<ChatDay> = {}): ChatDay => ({
  day: d,
  time: '10:30',
  sent: 2,
  received: 3,
  calls: [],
  transcript: null,
  ...patch,
});
const chat = (personId: string | null, days: ChatDay[], group: string | null = null) => ({
  personId,
  addAs: null,
  group,
  days,
});
const touchesOf = (personId: string) =>
  db
    .select({ id: touches.id, kind: touches.kind, body: touches.body, at: touches.occurredAt })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(eq(touchPeople.personId, personId))
    .all();
const person = (id: string) => db.select().from(people).where(eq(people.id, id)).get()!;

describe('matching people from a file', () => {
  it('goes by detail, then full name, then a first name only one person has', () => {
    const sam = m.createPerson(db, { firstName: 'Sam', lastName: 'Lee', phone: '+1 512 555 0100' });
    const ana = m.createPerson(db, { firstName: 'Ana', lastName: 'Ruiz', email: 'ana@x.com' });
    m.createPerson(db, { firstName: 'Kim', lastName: 'A' });
    m.createPerson(db, { firstName: 'Kim', lastName: 'B' });
    const ids = matchPeople(db, [
      { name: '+1 (512) 555-0100' },
      { name: 'sam lee' },
      { name: 'Ana' },
      { name: 'Someone', email: 'ANA@x.com' },
      { name: 'Kim' },
      { name: 'Sam Other' },
      { name: '' },
    ]).map((p) => p?.id ?? null);
    expect(ids).toEqual([sam, sam, ana, ana, null, null, null]);
  });

  it('tells apart names in other alphabets', () => {
    const ivan = m.createPerson(db, { firstName: 'Иван', lastName: 'Петров' });
    expect(matchPeople(db, [{ name: 'Анна Смирнова' }, { name: 'иван петров' }])).toEqual([
      null,
      { id: ivan, name: 'Иван Петров' },
    ]);
    expect(nameKey('小', '明')).not.toBe(nameKey('大', '华'));
    // The contacts import used to offer to merge these two.
    const [row] = planImportContacts(db, [
      { ...emptyContact(), firstName: 'Анна', lastName: 'Смирнова' },
    ]);
    expect(row!.action).toBe('new');
  });
});

describe('WhatsApp chats', () => {
  it('logs a touch per day and per call, once, and updates a day that grew', () => {
    const id = m.createPerson(db, { firstName: 'Sam' });
    const days = [
      day('2025-01-02'),
      day('2026-06-10', { sent: 0, calls: [{ time: '19:00', video: true, minutes: 12 }] }),
    ];
    expect(importChats(db, [chat(id, days)], { now })).toMatchObject({ touches: 2, already: 0 });
    const list = touchesOf(id);
    expect(list.map((t) => [t.kind, t.body])).toEqual([
      ['text', 'WhatsApp: 2 sent, 3 received.'],
      ['video', 'WhatsApp video call, 12 min.'],
    ]);
    expect(person(id).lastTouchAt).toEqual(new Date('2026-06-10T19:00:00'));

    const again = importChats(db, [chat(id, [day('2025-01-02', { sent: 5 }), days[1]!])], { now });
    expect(again).toMatchObject({ touches: 0, already: 2 });
    expect(touchesOf(id)[0]!.body).toBe('WhatsApp: 5 sent, 3 received.');
  });

  it('keeps one you deleted deleted, and leaves a day you logged yourself alone', () => {
    const id = m.createPerson(db, { firstName: 'Sam' });
    importChats(db, [chat(id, [day('2025-01-02')])], { now });
    m.deleteTouch(db, touchesOf(id)[0]!.id);
    m.logTouch(db, {
      personIds: [id],
      kind: 'text',
      occurredAt: new Date('2025-01-05T09:00:00'),
      body: 'Mine',
    });
    const r = importChats(db, [chat(id, [day('2025-01-02'), day('2025-01-05')])], { now });
    expect(r.touches).toBe(0);
    expect(person(id).lastTouchAt).toEqual(new Date('2025-01-05T09:00:00'));
  });

  it('adds people who aren’t here once, keeps groups apart, and skips days to come', () => {
    const r = importChats(
      db,
      [
        { personId: null, addAs: 'Ana Ruiz', group: null, days: [day('2026-01-02')] },
        { personId: null, addAs: 'Ana Ruiz', group: 'Trip', days: [day('2026-01-02')] },
        { personId: null, addAs: '+44 20 7946 0018', group: null, days: [day('2030-01-01')] },
        chat('per_gone', [day('2026-01-02')]),
      ],
      { now },
    );
    expect(r).toMatchObject({ touches: 2 });
    expect(r.made.personIds).toHaveLength(2);
    expect(touchesOf(r.made.personIds[0]!).map((t) => t.body)).toContain(
      'WhatsApp group “Trip”: 2 sent, 3 received.',
    );
  });

  it('is undone completely, and can then be imported again', () => {
    const id = m.createPerson(db, { firstName: 'Sam' });
    const input = [
      chat(id, [day('2025-01-02')]),
      { personId: null, addAs: 'New One', group: null, days: [day('2025-01-03')] },
    ];
    const r = importChats(db, input, { now });
    undoHistoryImport(db, r.made);
    expect(db.select().from(touches).all()).toEqual([]);
    expect(person(id).lastTouchAt).toBeNull();
    expect(person(r.made.personIds[0]!).deletedAt).not.toBeNull();
    expect(importChats(db, input, { now }).touches).toBe(2);
  });

  it('doesn’t set off rules or webhooks', () => {
    db.insert(rules).values({ name: 'r', trigger: 'touch.logged' }).run();
    const id = m.createPerson(db, { firstName: 'Sam' });
    importChats(db, [chat(id, [day('2025-01-02'), day('2025-01-03')])], { now });
    importHistory(db, [item({ kind: 'note' }), item()], { now });
    const types = () =>
      db
        .select()
        .from(events)
        .all()
        .map((e) => e.type);
    expect(types()).toEqual(['person.created']);
    m.logTouch(db, { personIds: [id], kind: 'call' });
    expect(types()).toEqual(['person.created', 'touch.logged']);
  });
});

const item = (patch: Partial<HistoryItem> = {}): HistoryItem => ({
  who: { name: 'Sam', email: null, phone: null },
  day: '2025-04-03',
  time: '09:30',
  kind: 'call',
  body: 'Moving to Denver',
  ...patch,
});

describe('history from another CRM', () => {
  it('logs touches and dated notes, once', () => {
    const id = m.createPerson(db, { firstName: 'Sam', lastName: 'Lee' });
    // The same row twice in one file is two calls.
    const items = [item(), item(), item({ kind: 'note', body: 'Likes tea' })];
    expect(importHistory(db, items, { now })).toMatchObject({ touches: 2, notes: 1 });
    const note = db.select().from(notes).where(eq(notes.personId, id)).get()!;
    expect(note).toMatchObject({ body: 'Likes tea', createdAt: new Date('2025-04-03T09:30:00') });
    expect(importHistory(db, items, { now })).toMatchObject({ touches: 0, notes: 0, already: 3 });
  });

  it('leaves out people who aren’t here, or adds each of them once', () => {
    const items = [
      item({ who: { name: 'Bo Chen', email: 'bo@x.com', phone: null } }),
      item({ who: { name: 'Bo Chen', email: 'bo@x.com', phone: null }, day: '2025-05-01' }),
    ];
    expect(importHistory(db, items, { now })).toMatchObject({ touches: 0 });
    const r = importHistory(db, items, { now, addMissing: true });
    expect(r.made.personIds).toHaveLength(1);
    expect(r.touches).toBe(2);
    expect(person(r.made.personIds[0]!)).toMatchObject({ firstName: 'Bo', lastName: 'Chen' });
  });
});

describe('extra columns on an imported person', () => {
  const bring = (patch: object, mergeIntoId: string | null = null) =>
    m.importContacts(
      db,
      [{ contact: { ...emptyContact(), firstName: 'Zoe', ...patch }, mergeIntoId }],
      { source: 'import:csv' },
    );
  it('puts people in a circle by name, or keeps the name as a tag', () => {
    const a = bring({ circle: 'close' }).created[0]!;
    const b = bring({ circle: 'VIP' }).created[0]!;
    expect(person(a).circleId).not.toBeNull();
    expect(person(b).circleId).toBeNull();
    expect(
      db
        .select({ name: tags.name })
        .from(personTags)
        .innerJoin(tags, eq(tags.id, personTags.tagId))
        .where(eq(personTags.personId, b))
        .all(),
    ).toEqual([{ name: 'VIP' }]);
  });
  it('starts their check-in clock from when you were last in touch, once', () => {
    const id = bring({ lastContact: '2025-03-01' }).created[0]!;
    expect(person(id).lastTouchAt).toEqual(new Date('2025-03-01T12:00:00'));
    bring({ lastContact: '2025-03-01' }, id);
    bring({ lastContact: '2024-01-01' }, id);
    expect(touchesOf(id)).toHaveLength(1);
  });

  it('fills custom fields, makes new ones once, and never writes over yours', () => {
    const diet = createField(db, { name: 'Diet', kind: 'choice', options: ['Vegan', 'Halal'] });
    const sam = m.createPerson(db, { firstName: 'Sam' });
    setFieldValue(db, sam, diet, 'Halal');
    const custom = (value: string) => [
      { name: 'diet', kind: 'choice' as const, options: [], value },
      { name: 'Shoe size', kind: 'number' as const, options: [], value: '42' },
    ];
    const bring = (firstName: string, value: string, mergeIntoId?: string) =>
      m.importContacts(
        db,
        [{ contact: { ...emptyContact(), firstName, custom: custom(value) }, mergeIntoId }],
        { source: 'import:csv' },
      );
    bring('Sam', 'Vegan', sam);
    const kim = bring('Kim', 'Vegan').created[0]!;
    const jo = bring('Jo', 'Paleo').created[0]!;
    const has = (id: string) => fieldsForPerson(db, id).map((f) => f.value);
    expect(listFields(db).map((f) => [f.name, f.kind])).toEqual([
      ['Diet', 'choice'],
      ['Shoe size', 'number'],
    ]);
    expect(has(sam)).toEqual(['Halal', '42']);
    expect(has(kim)).toEqual(['Vegan', '42']);
    expect(has(jo)).toEqual([null, '42']);
    expect(db.select().from(notes).where(eq(notes.personId, jo)).get()!.body).toBe('diet: Paleo');
  });
});
