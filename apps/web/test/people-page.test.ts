import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createDb, eq, openSqlite, people, upgradeOpen, type Database } from '@crm/db';

vi.mock('server-only', () => ({}));
let db: Database;
vi.mock('../src/server/db', () => ({ db: () => db }));

const { pagePeople } = await import('../src/server/people');
const m = await import('../src/server/model/mutations');

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const longAgo = new Date(Date.now() - 400 * 864e5);

describe('pagePeople', () => {
  it('pages through everyone in name order and counts them all', () => {
    for (let i = 0; i < 25; i++)
      m.createPerson(db, { firstName: `P${String(i).padStart(2, '0')}` });
    const first = pagePeople({}, { offset: 0, limit: 10 });
    const third = pagePeople({}, { offset: 20, limit: 10 });
    expect(first.total).toBe(25);
    expect(first.people.map((p) => p.firstName)).toEqual(
      Array.from({ length: 10 }, (_, i) => `P${String(i).padStart(2, '0')}`),
    );
    expect(third.people.map((p) => p.firstName)).toEqual(['P20', 'P21', 'P22', 'P23', 'P24']);
  });

  it('finds overdue people beyond the first page of names', () => {
    // 30 people who aren't due, then one overdue person last in A–Z order.
    for (let i = 0; i < 30; i++) m.createPerson(db, { firstName: `A${i}` });
    const z = m.createPerson(db, { firstName: 'Zed' });
    db.update(people)
      .set({ circleId: 'cir_inner', createdAt: longAgo })
      .where(eq(people.id, z))
      .run();
    const due = pagePeople({ health: 'due' }, { offset: 0, limit: 10 });
    expect(due.total).toBe(1);
    expect(due.people[0]?.id).toBe(z);
  });

  it('counts without loading rows when the limit is 0', () => {
    for (let i = 0; i < 3; i++) m.createPerson(db, { firstName: `Q${i}` });
    expect(pagePeople({}, { offset: 0, limit: 0 })).toEqual({ people: [], total: 3 });
  });
});
