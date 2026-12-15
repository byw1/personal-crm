import { describe, it, expect, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  companies,
  createDb,
  eq,
  noteMentions,
  openSqlite,
  people,
  personTags,
  talkingPoints,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { mentionToken } from '@crm/core/shared';
import * as m from '../src/server/model/mutations';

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

const person = (id: string) => db.select().from(people).where(eq(people.id, id)).get()!;

describe('people', () => {
  it('creates someone with a job, email and phone, reusing companies by name', () => {
    const a = m.createPerson(db, {
      firstName: ' Sarah ',
      company: 'Stripe',
      title: 'Eng',
      email: 'S@x.io',
      phone: '512 555 0100',
    });
    m.createPerson(db, { firstName: 'Tom', company: 'stripe' });
    expect(person(a).firstName).toBe('Sarah');
    expect(db.select().from(companies).all()).toHaveLength(1);
    expect(() => m.createPerson(db, { firstName: '  ' })).toThrow(m.InputError);
    expect(() => m.addContact(db, a, { kind: 'email', value: 'nope' })).toThrow(/email/);
  });

  it('sets tags without duplicates, any case', () => {
    const a = m.createPerson(db, { firstName: 'A' });
    m.setPersonTags(db, a, ['Founder', 'founder', ' climbing ', '']);
    m.setPersonTags(db, a, ['FOUNDER', 'book club']);
    expect(db.select().from(personTags).where(eq(personTags.personId, a)).all()).toHaveLength(2);
  });

  it('won’t let someone introduce themselves', () => {
    const a = m.createPerson(db, { firstName: 'A' });
    expect(() => m.updatePerson(db, a, { introducedById: a })).toThrow(m.InputError);
  });
});

describe('notes', () => {
  it('links every mention, and keeps the links in step on edit', () => {
    const sarah = m.createPerson(db, { firstName: 'Sarah' });
    const sam = m.createPerson(db, { firstName: 'Sam' });
    const lee = m.createPerson(db, { firstName: 'Lee' });
    const note = m.createNote(db, {
      personId: sarah,
      body: `Dinner with ${mentionToken('Sam', sam)} and ${mentionToken('Sarah', sarah)} and ${mentionToken('Ghost', 'per_doesnotexist')}`,
    });
    const linked = () =>
      db
        .select()
        .from(noteMentions)
        .where(eq(noteMentions.noteId, note))
        .all()
        .map((r) => r.personId);
    expect(linked()).toEqual([sam]); // not the subject, not a ghost
    m.updateNote(db, note, `Now with ${mentionToken('Lee', lee)}`);
    expect(linked()).toEqual([lee]);
    expect(() => m.createNote(db, { personId: sarah, body: '  ' })).toThrow(m.InputError);
  });
});

describe('touches', () => {
  it('moves last touch for everyone there, ticks talking points, and recomputes on delete', () => {
    const a = m.createPerson(db, { firstName: 'A' });
    const b = m.createPerson(db, { firstName: 'B' });
    const tp = m.addTalkingPoint(db, a, 'Ask about the move');
    const earlier = new Date('2026-01-01T12:00:00Z');
    m.logTouch(db, { personIds: [a], kind: 'call', occurredAt: earlier });
    const t2 = m.logTouch(db, { personIds: [a, b], kind: 'meet', talkingPointIds: [tp] });
    expect(person(a).lastTouchAt!.getTime()).toBeGreaterThan(earlier.getTime());
    expect(person(b).lastTouchAt).not.toBeNull();
    expect(db.select().from(talkingPoints).get()?.doneAt).not.toBeNull();

    m.deleteTouch(db, t2);
    expect(person(a).lastTouchAt?.getTime()).toBe(earlier.getTime());
    expect(person(b).lastTouchAt).toBeNull();
    expect(() => m.logTouch(db, { personIds: [], kind: 'call' })).toThrow(m.InputError);
    expect(() =>
      m.logTouch(db, { personIds: [a], kind: 'call', occurredAt: new Date(Date.now() + 864e5) }),
    ).toThrow(/future/);
  });
});

describe('dates and relationships', () => {
  it('validates dates and needs the other side of a relationship', () => {
    const a = m.createPerson(db, { firstName: 'A' });
    expect(() => m.addImportantDate(db, a, { kind: 'birthday', month: 2, day: 30 })).toThrow(
      /exist/,
    );
    expect(() => m.addImportantDate(db, a, { kind: 'other', month: 2, day: 3 })).toThrow(/what/);
    m.addImportantDate(db, a, { kind: 'birthday', month: 2, day: 29 });
    expect(() => m.addRelationship(db, a, { kind: 'friend' })).toThrow(m.InputError);
    expect(() => m.addRelationship(db, a, { kind: 'friend', relatedPersonId: a })).toThrow(
      m.InputError,
    );
    m.addRelationship(db, a, { kind: 'child', relatedName: 'Mia' });
  });
});
