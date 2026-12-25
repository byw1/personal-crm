import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { currentRegion, setRegion } from '@crm/core';
import {
  commDays,
  commThreads,
  contactMethods,
  createDb,
  eq,
  openSqlite,
  touches,
  upgradeOpen,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import { runCleanup } from '../src/server/model/cleanup';
import { ingestComms, waitingOnYou } from '../src/server/model/messages';
import { loadRegion, saveRegion, savedRegion } from '../src/server/model/region';
import { findPersonByContact } from '../src/server/platform/data';

const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));
const NOW = new Date(2026, 11, 15, 12);
const at = (daysAgo: number) => new Date(+NOW - daysAgo * 864e5).toISOString();

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});
afterEach(() => setRegion(null));

const phonesOf = (id: string) =>
  db
    .select({ value: contactMethods.value })
    .from(contactMethods)
    .where(eq(contactMethods.personId, id))
    .all()
    .map((r) => r.value);

/** They texted two days ago from `handle`; you texted on the 10th. */
const sync = (handle: string) =>
  ingestComms(
    db,
    {
      days: [{ handle, day: '2026-12-10', channel: 'message', inbound: 1, outbound: 2 }],
      calls: [],
      threads: [
        { handle, lastInAt: at(2), lastOutAt: at(5), lastInKind: 'message', lastInPreview: 'Hi' },
      ],
    } as Parameters<typeof ingestComms>[1],
    { now: NOW },
  );

describe('region setting', () => {
  it('is the US style until one is saved, and fills in what a country usually does', () => {
    expect(savedRegion(db)).toBeNull();
    expect(loadRegion(db)).toMatchObject({ country: 'US', weekStart: 1 });
    saveRegion(db, { country: 'GB' });
    expect(currentRegion()).toMatchObject({ country: 'GB', dateOrder: 'dmy', hour12: false });
    saveRegion(db, { country: 'GB', hour12: true, weekStart: 0 });
    setRegion(null);
    expect(loadRegion(db)).toMatchObject({ country: 'GB', hour12: true, weekStart: 0 });
  });

  it('refuses a country that is not one, and bad formats', () => {
    expect(saveRegion(db, { country: 'ZZ' })).toBeNull();
    expect(savedRegion(db)).toBeNull();
    saveRegion(db, { country: 'GB', dateOrder: 'x' as never, weekStart: 3 as never });
    expect(currentRegion()).toMatchObject({ dateOrder: 'dmy', weekStart: 1 });
  });
});

describe('matching texts outside the US', () => {
  it('logs a text from +33… to someone saved as 06…', () => {
    saveRegion(db, { country: 'FR' });
    const id = m.createPerson(db, { firstName: 'Léa', phone: '06 12 34 56 78' });
    expect(sync('+33612345678').touches).toBe(1);
    expect(waitingOnYou(db, NOW).map((w) => w.personId)).toEqual([id]);
    expect(findPersonByContact(db, { phone: '+33 6 12 34 56 78' })).toBe(id);
  });

  it('tidying numbers never breaks a match', () => {
    saveRegion(db, { country: 'GB' });
    const id = m.createPerson(db, { firstName: 'Tom', phone: '+44 (0)2079460958' });
    const us = m.createPerson(db, { firstName: 'Sam', phone: '+14155550123' });
    runCleanup(db);
    expect(phonesOf(id)).toEqual(['020 7946 0958']);
    expect(phonesOf(us)).toEqual(['+1 415 555 0123']);
    expect(findPersonByContact(db, { phone: '+442079460958' })).toBe(id);
    expect(findPersonByContact(db, { phone: '+14155550123' })).toBe(us);
  });
});

describe('changing country', () => {
  it('keeps US numbers matching after a move to France', () => {
    const id = m.createPerson(db, { firstName: 'Sam', phone: '(415) 555-0123' });
    sync('+14155550123');
    saveRegion(db, { country: 'FR' });
    expect(phonesOf(id)).toEqual(['+1 415 555 0123']);
    expect(waitingOnYou(db, NOW).map((w) => w.personId)).toEqual([id]);
    // A later sync of the same days finds the same touch, not a second one.
    expect(sync('+14155550123').touches).toBe(0);
    expect(db.select().from(touches).all()).toHaveLength(1);
  });

  it('moves conversations that were filed under a local number', () => {
    const id = m.createPerson(db, { firstName: 'Léa', phone: '06 12 34 56 78' });
    sync('0612345678');
    sync('+33612345678'); // the same person, not recognised yet
    expect(waitingOnYou(db, NOW)).toHaveLength(1);
    saveRegion(db, { country: 'FR' });
    expect(waitingOnYou(db, NOW).map((w) => w.personId)).toEqual([id]);
    expect(db.select().from(commThreads).all()).toHaveLength(1);
    expect(db.select().from(commDays).all()).toMatchObject([
      { handle: 'phone:3612345678', inbound: 2, outbound: 4 },
    ]);
  });

  it('there and back again leaves everyone reachable', () => {
    const id = m.createPerson(db, { firstName: 'Tom', phone: '+442079460958' });
    saveRegion(db, { country: 'GB' });
    runCleanup(db);
    saveRegion(db, { country: 'US' });
    expect(phonesOf(id)).toEqual(['+44 20 7946 0958']);
    expect(findPersonByContact(db, { phone: '+442079460958' })).toBe(id);
  });
});
