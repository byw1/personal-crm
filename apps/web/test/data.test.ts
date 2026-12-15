import { describe, it, expect, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  contactMethods,
  createDb,
  eq,
  importantDates,
  noteMentions,
  notes,
  openSqlite,
  people,
  personTags,
  positions,
  relationships,
  tags,
  touchPeople,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { mentionToken, parseContactsFile, parseCsv, parseVCards } from '@crm/core/shared';
import * as m from '../src/server/model/mutations';
import { planImport } from '../src/server/model/imports';
import { duplicateCandidates } from '../src/server/model/duplicates';
import { exportCsv, exportJson, exportVCards } from '../src/server/model/export';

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
const methodsOf = (id: string) =>
  db.select().from(contactMethods).where(eq(contactMethods.personId, id)).all();
const live = () =>
  db
    .select()
    .from(people)
    .all()
    .filter((p) => !p.deletedAt);

const VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Lindqvist;Sarah;;;',
  'ORG:Stripe',
  'TITLE:Designer',
  'EMAIL;type=WORK:sarah@stripe.com',
  'TEL;type=CELL:+1 512 555 0100',
  'BDAY:--04-12',
  'NOTE:Met at Config',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Becker;Tom;;;',
  'EMAIL:tom@figma.com',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Becker;Tommy;;;',
  'EMAIL:TOM@figma.com',
  'TEL:512 555 0111',
  'END:VCARD',
].join('\n');

describe('import', () => {
  it('previews new people and matches, folds same-file repeats, then imports with a tag', () => {
    const existing = m.createPerson(db, { firstName: 'Sarah', phone: '(512) 555-0100' });
    const plan = planImport(db, VCF);
    expect(plan.format).toBe('vcard');
    expect(plan.combined).toBe(1);
    expect(plan.rows.map((r) => [r.contact.firstName, r.action, r.match?.why ?? null])).toEqual([
      ['Sarah', 'merge', 'detail'],
      ['Tom', 'new', null],
    ]);
    expect(plan.rows[1]!.contact.phones).toHaveLength(1);

    const res = m.importContacts(
      db,
      plan.rows.map((r) => ({
        contact: r.contact,
        mergeIntoId: r.action === 'merge' ? r.match!.id : null,
      })),
      { source: 'import:vcard', tag: 'Imported from Apple' },
    );
    expect(res).toEqual({ created: [expect.any(String)], updated: [existing] });

    const sarah = person(existing);
    expect(sarah.lastName).toBe('Lindqvist');
    // The phone she had isn't added twice; the email is new.
    expect(
      methodsOf(existing)
        .map((c) => c.kind)
        .sort(),
    ).toEqual(['email', 'phone']);
    expect(db.select().from(positions).where(eq(positions.personId, existing)).all()).toHaveLength(
      1,
    );
    expect(
      db.select().from(importantDates).where(eq(importantDates.personId, existing)).get(),
    ).toMatchObject({
      month: 4,
      day: 12,
      year: null,
    });
    expect(db.select().from(notes).where(eq(notes.personId, existing)).get()?.body).toBe(
      'Met at Config',
    );
    const tom = person(res.created[0]!);
    expect(tom.source).toBe('import:vcard');
    expect(db.select().from(personTags).all()).toHaveLength(2);

    // Importing the same file again changes nothing.
    const again = planImport(db, VCF);
    expect(again.rows.every((r) => r.action === 'merge')).toBe(true);
    m.importContacts(
      db,
      again.rows.map((r) => ({ contact: r.contact, mergeIntoId: r.match!.id })),
      { source: 'import:vcard' },
    );
    expect(live()).toHaveLength(2);
    expect(methodsOf(existing)).toHaveLength(2);
    expect(db.select().from(notes).all()).toHaveLength(1);
  });

  it('imports LinkedIn connections with when you connected', () => {
    const csv =
      'First Name,Last Name,URL,Email Address,Company,Position,Connected On\nPriya,Shah,https://www.linkedin.com/in/priya,,Notion,Engineer,15 Mar 2021\n';
    const { contacts } = parseContactsFile(csv);
    const { created } = m.importContacts(
      db,
      contacts.map((contact) => ({ contact })),
      {
        source: 'import:linkedin',
      },
    );
    const p = person(created[0]!);
    expect(p).toMatchObject({ metOn: '2021-03-15', howWeMet: 'Connected on LinkedIn' });
    expect(methodsOf(p.id)[0]).toMatchObject({ kind: 'social', label: 'LinkedIn' });
  });
});

describe('merge', () => {
  it('folds one person into another, keeping everything and fixing mentions', () => {
    const keep = m.createPerson(db, {
      firstName: 'Sarah',
      email: 'sarah@stripe.com',
      company: 'Stripe',
    });
    const drop = m.createPerson(db, {
      firstName: 'Sas',
      lastName: 'Lindqvist',
      email: 'SARAH@stripe.com',
      phone: '512 555 0100',
      company: 'Stripe',
      city: 'Austin',
    });
    const friend = m.createPerson(db, { firstName: 'Sam' });
    m.setPersonTags(db, keep, ['Design']);
    m.setPersonTags(db, drop, ['design', 'Climbing']);
    m.addRelationship(db, friend, { kind: 'friend', relatedPersonId: drop });
    m.addRelationship(db, keep, { kind: 'friend', relatedPersonId: drop }); // becomes self: dropped
    m.addImportantDate(db, drop, { kind: 'birthday', month: 4, day: 12 });
    m.logTouch(db, { personIds: [keep, drop], kind: 'meet', occurredAt: new Date('2026-01-01') });
    const later = m.logTouch(db, {
      personIds: [drop],
      kind: 'call',
      occurredAt: new Date('2026-02-01'),
    });
    const note = m.createNote(db, { personId: friend, body: `Saw ${mentionToken('Sas', drop)}` });
    m.createNote(db, { personId: drop, body: 'Their note' });

    m.mergePeople(db, keep, drop, { firstName: 'keep' });

    expect(db.select().from(people).where(eq(people.id, drop)).get()).toBeUndefined();
    const p = person(keep);
    expect(p).toMatchObject({ firstName: 'Sarah', lastName: 'Lindqvist', city: 'Austin' });
    expect(p.lastTouchAt?.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(
      methodsOf(keep)
        .map((c) => c.kind)
        .sort(),
    ).toEqual(['email', 'phone']);
    expect(db.select().from(positions).where(eq(positions.personId, keep)).all()).toHaveLength(1);
    expect(db.select().from(personTags).where(eq(personTags.personId, keep)).all()).toHaveLength(2);
    expect(
      db
        .select()
        .from(relationships)
        .all()
        .map((r) => [r.personId, r.relatedPersonId]),
    ).toEqual([[friend, keep]]);
    expect(
      db.select().from(importantDates).where(eq(importantDates.personId, keep)).all(),
    ).toHaveLength(1);
    expect(
      db.select().from(touchPeople).where(eq(touchPeople.touchId, later)).all()[0]!.personId,
    ).toBe(keep);
    expect(db.select().from(touchPeople).all()).toHaveLength(2);
    expect(db.select().from(notes).where(eq(notes.id, note)).get()!.body).toContain(`](${keep})`);
    expect(
      db.select().from(noteMentions).where(eq(noteMentions.noteId, note)).get()!.personId,
    ).toBe(keep);
    expect(db.select().from(notes).where(eq(notes.personId, keep)).all()).toHaveLength(1);
    expect(() => m.mergePeople(db, keep, keep)).toThrow(m.InputError);
  });

  it('finds duplicates, and forgets pairs you dismiss', () => {
    const a = m.createPerson(db, { firstName: 'Tom', lastName: 'Becker' });
    const b = m.createPerson(db, { firstName: 'Tom', lastName: 'Becker', email: 't@x.io' });
    const c = m.createPerson(db, { firstName: 'T', email: 'T@x.io' });
    const found = () =>
      duplicateCandidates(db).map((d) => [[d.a, d.b].sort().join('|'), d.strength]);
    expect(found()).toEqual([
      [[b, c].sort().join('|'), 'strong'],
      [[a, b].sort().join('|'), 'name'],
    ]);
    m.dismissDuplicate(db, b, a);
    expect(duplicateCandidates(db)).toHaveLength(1);
  });
});

describe('bulk edit', () => {
  it('tags, circles, archives and trashes many at once', () => {
    const ids = ['A', 'B', 'C'].map((firstName) => m.createPerson(db, { firstName }));
    expect(m.bulkEditPeople(db, ids, { kind: 'addTag', tag: 'Climbing' })).toBe(3);
    m.bulkEditPeople(db, ids, { kind: 'addTag', tag: 'climbing' });
    expect(db.select().from(personTags).all()).toHaveLength(3);
    expect(db.select().from(tags).all()).toHaveLength(1);
    m.bulkEditPeople(db, ids.slice(0, 1), { kind: 'removeTag', tag: 'CLIMBING' });
    expect(db.select().from(personTags).all()).toHaveLength(2);
    m.bulkEditPeople(db, ids, { kind: 'star', value: true });
    m.bulkEditPeople(db, ids.slice(1), { kind: 'archive', value: true });
    m.bulkEditPeople(db, ids.slice(2), { kind: 'trash' });
    expect(
      ids.map((id) => [person(id).starred, !!person(id).archivedAt, !!person(id).deletedAt]),
    ).toEqual([
      [true, false, false],
      [true, true, false],
      [true, true, true],
    ]);
    expect(() => m.bulkEditPeople(db, [], { kind: 'trash' })).toThrow(m.InputError);
  });
});

describe('export', () => {
  it('writes JSON, CSV and vCard that read back in', () => {
    const a = m.createPerson(db, {
      firstName: 'Ana',
      lastName: 'Ruiz',
      email: 'ana@acme.com',
      phone: '+44 20 7946 0000',
      company: 'Acme, Inc',
      title: 'CTO',
    });
    m.addImportantDate(db, a, { kind: 'birthday', month: 2, day: 29 });
    m.setPersonTags(db, a, ['Book club']);
    m.createPerson(db, { firstName: 'Gone' });
    m.bulkEditPeople(db, [live()[1]!.id], { kind: 'trash' });

    const json = JSON.parse(exportJson(db));
    expect(json.tables.people).toHaveLength(2); // the trash is in the backup
    const csv = parseCsv(exportCsv(db));
    expect(csv).toHaveLength(2);
    expect(csv[1]!.slice(0, 7)).toEqual([
      'Ana',
      'Ruiz',
      '',
      'Acme, Inc',
      'CTO',
      'ana@acme.com',
      '+44 20 7946 0000',
    ]);
    expect(parseContactsFile(exportCsv(db)).contacts[0]).toMatchObject({
      firstName: 'Ana',
      company: 'Acme, Inc',
      birthday: { month: 2, day: 29, year: null },
    });
    const [card] = parseVCards(exportVCards(db));
    expect(card).toMatchObject({ firstName: 'Ana', company: 'Acme, Inc', title: 'CTO' });
    expect(card!.emails[0]!.value).toBe('ana@acme.com');
  });
});
