import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  companies,
  createDb,
  eq,
  notes,
  openSqlite,
  people,
  reminders,
  tags,
  touchPeople,
  touches,
  upgradeOpen,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import { duePeople, upcomingDates } from '../src/server/model/today';
import {
  loadSampleWorkspace,
  removeSampleWorkspace,
  sampleStatus,
} from '../src/server/model/sample';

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

const NOW = new Date('2026-12-15T12:00:00');
const countOf = (
  table: typeof people | typeof companies | typeof notes | typeof touches | typeof tags,
) => db.select().from(table).all().length;

describe('sample workspace', () => {
  it('loads people that fill Today, and refuses to load twice', () => {
    expect(sampleStatus(db).loaded).toBe(false);
    const n = loadSampleWorkspace(db, NOW);
    expect(n).toBeGreaterThan(5);
    expect(sampleStatus(db)).toMatchObject({ loaded: true, people: n });

    expect(duePeople(db, NOW).length).toBeGreaterThan(0);
    expect(upcomingDates(db, '2026-12-15', 14).length).toBeGreaterThan(0);
    expect(countOf(notes)).toBeGreaterThan(0);
    expect(() => loadSampleWorkspace(db, NOW)).toThrow(/already/);
  });

  it('removes only what it added', () => {
    // Yours, before and after: a person at a company the sample also uses.
    const mine = m.createPerson(db, { firstName: 'Robin', company: 'Lumen Health' });
    loadSampleWorkspace(db, NOW);
    const later = m.createPerson(db, { firstName: 'Kit', company: 'Brightline Studio' });
    const maya = db.select().from(people).where(eq(people.firstName, 'Maya')).get()!;
    // A touch shared between Maya and one of yours survives, minus Maya.
    const shared = m.logTouch(db, { personIds: [maya.id, later], kind: 'call' });
    m.setPersonTags(db, later, ['climbing']);

    const removed = removeSampleWorkspace(db);
    expect(removed).toBeGreaterThan(5);
    expect(sampleStatus(db)).toMatchObject({ loaded: false, people: 0 });

    const left = db
      .select({ id: people.id })
      .from(people)
      .all()
      .map((r) => r.id);
    expect(left.sort()).toEqual([mine, later].sort());
    // Lumen existed before; Brightline was made by the sample but Kit works there now.
    const names = db
      .select({ name: companies.name })
      .from(companies)
      .all()
      .map((r) => r.name);
    expect(names.sort()).toEqual(['Brightline Studio', 'Lumen Health']);
    // Sample-only tags are gone, the one Kit uses stays.
    expect(
      db
        .select({ name: tags.name })
        .from(tags)
        .all()
        .map((r) => r.name),
    ).toEqual(['climbing']);
    expect(db.select().from(touches).where(eq(touches.id, shared)).get()).toBeTruthy();
    expect(
      db
        .select()
        .from(touchPeople)
        .all()
        .map((r) => r.personId),
    ).toEqual([later]);
    expect(countOf(touches)).toBe(1);
    expect(countOf(notes)).toBe(0);
    expect(db.select().from(reminders).all()).toEqual([]);
  });

  it('removes sample people even from the trash, and can load again after', () => {
    loadSampleWorkspace(db, NOW);
    const maya = db.select().from(people).where(eq(people.firstName, 'Maya')).get()!;
    db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, maya.id)).run();
    removeSampleWorkspace(db);
    expect(countOf(people)).toBe(0);
    expect(countOf(companies)).toBe(0);
    loadSampleWorkspace(db, NOW);
    expect(sampleStatus(db).loaded).toBe(true);
  });
});
