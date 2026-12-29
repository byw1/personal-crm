import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  createDb,
  emailMessages,
  emailPeople,
  eq,
  openSqlite,
  people,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { buildIndex, searchNames } from '../src/lib/name-index';
import { createField, setFieldValue } from '../src/server/model/fields';
import * as m from '../src/server/model/mutations';
import { nameList, nameListJson } from '../src/server/model/names';
import { MARK, searchEverything, shortDay } from '../src/server/model/search';

const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

describe('searchEverything', () => {
  it('says who each result is about and links to it on their page', () => {
    const sam = m.createPerson(db, { firstName: 'Sam', lastName: 'Reed' });
    const touch = m.logTouch(db, { personIds: [sam], kind: 'meet', body: 'The **falcon** launch' });
    const mail = db
      .insert(emailMessages)
      .values({
        messageId: 'a',
        threadKey: 'a',
        direction: 'in',
        fromEmail: 'sam@example.com',
        subject: 'Falcon budget',
        sentAt: new Date(),
      })
      .returning()
      .get().id;
    db.insert(emailPeople).values({ emailId: mail, personId: sam, role: 'from' }).run();

    expect(searchEverything(db, 'falcon')).toMatchObject([
      {
        kind: 'touch',
        text: `The ${MARK[0]}falcon${MARK[1]} launch`,
        about: 'Met Sam Reed',
        href: `/people/${sam}#${touch}`,
      },
      {
        kind: 'email',
        text: 'Falcon budget',
        about: 'Email with Sam Reed',
        href: `/people/${sam}`,
      },
    ]);
  });

  it('shows custom fields as people read them', () => {
    const sam = m.createPerson(db, { firstName: 'Sam', lastName: 'Reed' });
    setFieldValue(db, sam, createField(db, { name: 'Visa expires', kind: 'date' }), '2027-03-09');
    setFieldValue(db, sam, createField(db, { name: 'Story' }), `${'word '.repeat(40)}falcon`);
    expect(searchEverything(db, 'sam visa')).toMatchObject([
      {
        kind: 'field',
        text: 'Visa expires: March 9, 2027',
        about: 'Sam Reed',
        href: `/people/${sam}#details`,
      },
    ]);
    const [long] = searchEverything(db, 'falcon');
    expect(long!.text).toMatch(/^Story: ….*\u0002falcon\u0003$/);
    expect(long!.text.length).toBeLessThan(100);
    expect(searchEverything(db, 'story')[0]!.text).toMatch(/^Story: word word/);
  });

  it('shows bare days as they are, and the year when it isn’t this one', () => {
    const now = new Date('2026-12-25T12:00:00');
    expect(shortDay('2026-12-01', now)).toBe('Dec 1');
    expect(shortDay('2027-01-01', now)).toBe('Jan 1, 2027');
  });
});

describe('names on the device', () => {
  const index = () => buildIndex('1', nameList(db));
  const titles = (q: string) => searchNames(index(), q).map((h) => h.title);

  it('sends names and employers, and nothing else about anyone', () => {
    const id = m.createPerson(db, {
      firstName: 'Robert',
      lastName: 'Hale',
      company: 'Acme',
      email: 'rob@secret.example',
      city: 'Austin',
    } as Parameters<typeof m.createPerson>[1]);
    m.createPerson(db, { firstName: 'Old', lastName: 'Friend' });
    db.update(people).set({ archivedAt: new Date() }).where(eq(people.firstName, 'Old')).run();
    const { json, version } = nameListJson(db);
    expect(json).not.toMatch(/secret|Austin|Old/);
    expect(JSON.parse(json).people).toHaveLength(1);
    expect(JSON.parse(json).people[0].slice(0, 2)).toEqual([id, 'Robert Hale']);

    // A new version only when the list itself changes.
    m.logTouch(db, { personIds: [id], kind: 'call', body: null });
    expect(nameListJson(db).version).toBe(version);
    m.createPerson(db, { firstName: 'New' });
    expect(nameListJson(db).version).not.toBe(version);
  });

  it('finds people by nickname and typo, starred first, and leaves emails to the server', () => {
    m.createPerson(db, { firstName: 'Sarah', lastName: 'Adams' });
    const star = m.createPerson(db, { firstName: 'Sarah', lastName: 'Zeller' });
    db.update(people).set({ starred: true }).where(eq(people.id, star)).run();
    m.createPerson(db, { firstName: 'Robert', lastName: 'Hale' });
    expect(titles('sarah')).toEqual(['Sarah Zeller', 'Sarah Adams']);
    expect(titles('bob')).toEqual(['Robert Hale']);
    expect(titles('zelelr')).toEqual(['Sarah Zeller']);
    expect(titles('sarah@x.com')).toEqual([]);
    expect(titles('512 555')).toEqual([]);
    m.createPerson(db, { firstName: 'Lee', lastName: 'Studio54' });
    expect(titles('studio54')).toEqual(['Lee Studio54']);
  });
});
