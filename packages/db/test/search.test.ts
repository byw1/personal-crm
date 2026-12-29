import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { createDb, openSqlite, type Database } from '../src/client';
import { upgradeOpen } from '../src/upgrade';
import { searchIndex, type SearchKind, type SearchOptions } from '../src/search';
import {
  companies,
  contactMethods,
  customFields,
  customValues,
  emailMessages,
  emailPeople,
  notes,
  people,
  reminders,
  talkingPoints,
  touches,
  touchPeople,
} from '../src/schema';

const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const person = (firstName: string, lastName: string | null = null, nickname?: string) =>
  db.insert(people).values({ firstName, lastName, nickname }).returning().get().id;
const touch = (body: string | null, ...ids: string[]) => {
  const t = db
    .insert(touches)
    .values({ kind: 'call', occurredAt: new Date('2026-11-03T18:00:00Z'), body })
    .returning()
    .get();
  for (const personId of ids) db.insert(touchPeople).values({ touchId: t.id, personId }).run();
  return t.id;
};
const email = (subject: string, personId: string, touchId?: string) => {
  const e = db
    .insert(emailMessages)
    .values({
      messageId: subject,
      threadKey: subject,
      direction: 'in',
      fromEmail: 'x@example.com',
      subject,
      snippet: 'See attached',
      sentAt: new Date('2026-11-04T18:00:00Z'),
      touchId,
    })
    .returning()
    .get();
  db.insert(emailPeople).values({ emailId: e.id, personId, role: 'from' }).run();
  return e.id;
};
const ids = (q: string, opts?: SearchOptions) => searchIndex(db, q, opts).map((h) => h.id);
const only = (q: string, kind: SearchKind) => ids(q, { kinds: [kind] });

describe('searching everything', () => {
  it('finds calls, reminders, emails and talking points, with who and when', () => {
    const ana = person('Ana', 'Ruiz');
    const call = touch('Walked through the **lighthouse** budget', ana);
    const rem = db
      .insert(reminders)
      .values({ personId: ana, title: 'Send the lighthouse deck', dueOn: '2026-12-01' })
      .returning()
      .get().id;
    const mail = email('Lighthouse invoice', ana);
    const point = db
      .insert(talkingPoints)
      .values({ personId: ana, body: 'Ask about the lighthouse move' })
      .returning()
      .get().id;

    const hits = searchIndex(db, 'lighthouse');
    expect(hits.map((h) => [h.kind, h.id, h.parentId, h.at?.slice(0, 10) !== undefined])).toEqual([
      ['touch', call, ana, true],
      ['reminder', rem, ana, true],
      ['email', mail, ana, true],
      ['point', point, ana, true],
    ]);
    expect(hits[0]).toMatchObject({ at: '2026-11-03T18:00:00.000Z', match: 'exact' });
    expect(hits[0]!.snippet).toContain('[lighthouse]');
    expect(hits[1]).toMatchObject({ title: 'Send the lighthouse deck', at: '2026-12-01' });
  });

  it('follows edits and deletes', () => {
    const ana = person('Ana');
    const id = touch('Kayaking plans', ana);
    db.update(touches).set({ body: 'Sailing plans' }).where(eq(touches.id, id)).run();
    expect(only('kayaking', 'touch')).toEqual([]);
    expect(only('sailing', 'touch')).toEqual([id]);
    db.update(touches).set({ body: null }).where(eq(touches.id, id)).run();
    expect(only('sailing', 'touch')).toEqual([]);

    const later = touch(null, ana);
    db.update(touches).set({ body: 'Glacier hike' }).where(eq(touches.id, later)).run();
    expect(only('glacier', 'touch')).toEqual([later]);
    db.update(touches).set({ deletedAt: new Date() }).where(eq(touches.id, later)).run();
    expect(only('glacier', 'touch')).toEqual([]);

    const rem = db.insert(reminders).values({ title: 'Renew visa', dueOn: '2027-01-01' });
    const r = rem.returning().get().id;
    expect(only('visa', 'reminder')).toEqual([r]);
    db.delete(reminders).where(eq(reminders.id, r)).run();
    expect(only('visa', 'reminder')).toEqual([]);
  });

  it('leaves out what belongs to someone in the trash', () => {
    const ana = person('Ana');
    touch('Orchid show', ana);
    email('Orchid tickets', ana);
    db.insert(notes).values({ personId: ana, body: 'Grows orchids' }).run();
    expect(ids('orchid')).toHaveLength(3);
    db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, ana)).run();
    expect(ids('orchid')).toEqual([]);
    // Deleting for good leaves nothing behind.
    db.delete(people).where(eq(people.id, ana)).run();
    expect(ids('orchid')).toEqual([]);
  });

  it('finds custom fields by name, by value and with the person, as they change', () => {
    const sarah = person('Sarah', 'Lind');
    const tom = person('Tom', 'Reed');
    const diet = db.insert(customFields).values({ name: 'Diet' }).returning().get().id;
    const has = (personId: string, value: string) =>
      db.insert(customValues).values({ fieldId: diet, personId, value }).returning().get().id;
    const hers = has(sarah, 'Vegan');
    const his = has(tom, 'Kosher');
    expect(searchIndex(db, 'vegan')).toEqual([
      expect.objectContaining({ kind: 'field', id: hers, parentId: sarah, title: 'Diet' }),
    ]);
    expect(only('diet', 'field').sort()).toEqual([hers, his].sort());
    expect(only('diet kosher', 'field')).toEqual([his]);
    expect(only('sarah diet', 'field')).toEqual([hers]);

    db.update(customValues).set({ value: 'Halal' }).where(eq(customValues.id, his)).run();
    expect([ids('kosher'), ids('halal')]).toEqual([[], [his]]);
    db.update(customFields).set({ name: 'Eats' }).where(eq(customFields.id, diet)).run();
    expect([ids('diet'), only('eats halal', 'field')]).toEqual([[], [his]]);

    const trash = (deletedAt: Date | null) =>
      db.update(customFields).set({ deletedAt }).where(eq(customFields.id, diet)).run();
    trash(new Date());
    expect(ids('halal')).toEqual([]);
    trash(null);
    expect(ids('halal')).toEqual([his]);

    db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, sarah)).run();
    expect(ids('vegan')).toEqual([]);
    db.delete(customFields).where(eq(customFields.id, diet)).run();
    const left = db.$client.prepare(`select count(*) n from search_index where kind = 'field'`);
    expect(left.get()).toEqual({ n: 0 });
  });

  it('shows an email once, not again as the touch it was logged as', () => {
    const ana = person('Ana');
    const t = touch('Ana wrote: Quarterly numbers', ana);
    const mail = email('Quarterly numbers', ana, t);
    expect(ids('quarterly')).toEqual([mail]);
  });

  it('finds what was said with someone by their name and a word from it', () => {
    const sarah = person('Sarah', 'Lind');
    const tom = person('Thomas', 'Reed');
    const mine = touch('Went over pricing', sarah);
    touch('Pricing again', tom);
    expect(only('sarah pricing', 'touch')).toEqual([mine]);
    expect(only('pricing with sarah lind', 'touch')).toEqual([mine]);
    expect(only('tom pricing', 'touch')).toHaveLength(1);
    expect(only('sarah gardening', 'touch')).toEqual([]);
  });

  it('gives every kind a share of the results', () => {
    const ana = person('Ana');
    for (let i = 0; i < 30; i++) email(`Harbor update ${i}`, ana);
    const note = db.insert(notes).values({ personId: ana, body: 'Harbor cruise' }).returning();
    const id = note.get().id;
    const hits = searchIndex(db, 'harbor', { limit: 10 });
    expect(hits).toHaveLength(10);
    expect(hits[0]!.id).toBe(id);
  });
});

describe('nicknames and typos', () => {
  it('finds Robert by Bob, after anyone really called Bob', () => {
    const robert = person('Robert', 'Hale');
    const bob = person('Bob', 'Stone');
    person('Roberta', 'Quinn');
    const hits = searchIndex(db, 'bob', { kinds: ['person'] });
    expect(hits.map((h) => [h.id, h.match])).toEqual([
      [bob, 'exact'],
      [robert, 'nickname'],
    ]);
    expect(only('bob hale', 'person')).toEqual([robert]);
    expect(ids('bob', { kinds: ['person'], exact: true })).toEqual([bob]);
  });

  it('forgives a slip only when nothing matches as typed', () => {
    const katya = person('Katherine', 'Oduya');
    const acme = db.insert(companies).values({ name: 'Lighthouse Labs' }).returning().get().id;
    const note = db.insert(notes).values({ personId: katya, body: 'Loves gardening' }).returning();
    const noteId = note.get().id;
    expect(only('kathrine', 'person')).toEqual([katya]);
    expect(only('oduay', 'person')).toEqual([katya]);
    expect(only('lighthosue', 'company')).toEqual([acme]);
    expect(only('gardning', 'note')).toEqual([noteId]);
    expect(searchIndex(db, 'oduay')[0]!.match).toBe('typo');
    expect(ids('oduay', { exact: true })).toEqual([]);

    // "Marin" is somebody, so "Martin" isn't offered.
    const marin = person('Marin');
    person('Martin');
    expect(only('marin', 'person')).toEqual([marin]);
  });

  it('still finds the person when a note has the same slip', () => {
    const priya = person('Priyanka');
    db.insert(notes).values({ body: 'Met Priynaka at lunch' }).run();
    expect(ids('priynaka')).toContain(priya);
  });

  it('finds a phone number however it was typed', () => {
    const ana = person('Ana');
    db.insert(contactMethods)
      .values({ personId: ana, kind: 'phone', value: '(512) 555-0142', normalized: '+15125550142' })
      .run();
    for (const q of ['5125550142', '512-555-0142', '+1 512 555 0142', '0142']) {
      expect(only(q, 'person'), q).toEqual([ana]);
    }
    expect(only('5125550199', 'person')).toEqual([]);
  });

  it('finds a French number saved the way it is dialled at home, and the other way round', () => {
    const lea = person('Léa');
    const luc = person('Luc');
    db.insert(contactMethods)
      .values([
        { personId: lea, kind: 'phone', value: '06 12 34 56 78', normalized: '0612345678' },
        { personId: luc, kind: 'phone', value: '+33 6 98 76 54 32', normalized: '+33698765432' },
      ])
      .run();
    for (const q of ['+33 6 12 34 56 78', '0612345678'])
      expect(only(q, 'person'), q).toEqual([lea]);
    for (const q of ['06 98 76 54 32', '+33698765432']) expect(only(q, 'person'), q).toEqual([luc]);
  });
});
