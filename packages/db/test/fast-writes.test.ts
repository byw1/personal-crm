import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createDb, narrowSearchTrigger, openSqlite, type Database } from '../src/client';
import { eq } from '../src/index';
import { upgradeOpen } from '../src/upgrade';
import { circles, companies, contactMethods, people, positions, touches } from '../src/schema';

const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  narrowSearchTrigger(sqlite);
  db = createDb(sqlite);
});
afterEach(() => db.$client.close());

const all = <T>(sql: string, ...args: unknown[]) => db.$client.prepare(sql).all(...args) as T[];

describe('deleting', () => {
  // Without one, deleting a touch read every email, note and reminder there is.
  it('has an index for every column that points at another table', () => {
    const missing: string[] = [];
    for (const { name } of all<{ name: string }>(
      `select name from sqlite_master where type = 'table' and sql not like 'create virtual%'`,
    )) {
      const first = all<{ name: string }>(`select name from pragma_index_list(?)`, name).map(
        (i) => all<{ name: string }>(`select name from pragma_index_info(?)`, i.name)[0]?.name,
      );
      for (const fk of all<{ from: string; table: string }>(
        `select "from", "table" from pragma_foreign_key_list(?)`,
        name,
      )) {
        // There is one user; signing in never deletes them.
        if (fk.table !== 'users' && !first.includes(fk.from)) missing.push(`${name}.${fk.from}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('the search trigger', () => {
  const entry = (id: string) =>
    all<{ id: number; title: string; body: string }>(
      `select id, title, body from search_index where kind = 'person' and ref_id = ?`,
      id,
    )[0]!;
  const add = () =>
    db.insert(people).values({ firstName: 'Ana' }).returning({ id: people.id }).get().id;

  it('leaves the search entry alone when nothing searchable changed', () => {
    const id = add();
    // Another row after it, so a rebuilt entry would get a new number.
    add();
    const before = entry(id);
    db.update(people)
      .set({ starred: true, lastTouchAt: new Date(), snoozedUntil: new Date(), cadenceDays: 9 })
      .where(eq(people.id, id))
      .run();
    expect(entry(id)).toEqual(before);
  });

  it('follows every field search reads', () => {
    const id = add();
    const fields = {
      firstName: 'Beatriz',
      lastName: 'Costa',
      nickname: 'Bia',
      summary: 'Sculptor',
      city: 'Porto',
      region: 'Norte',
      country: 'Portugal',
      howWeMet: 'Residency',
    };
    for (const [field, value] of Object.entries(fields)) {
      db.update(people)
        .set({ [field]: value })
        .where(eq(people.id, id))
        .run();
      const e = entry(id);
      expect(`${e.title} ${e.body}`, field).toContain(value);
    }
  });

  it('follows a renamed company to the people who work there', () => {
    const personId = add();
    const companyId = db
      .insert(companies)
      .values({ name: 'Oldco' })
      .returning({ id: companies.id })
      .get().id;
    db.insert(positions).values({ personId, companyId }).run();
    expect(entry(personId).body).toContain('Oldco');
    db.update(companies).set({ name: 'Newco' }).where(eq(companies.id, companyId)).run();
    expect(entry(personId).body).toContain('Newco');
    expect(entry(personId).body).not.toContain('Oldco');
  });

  it('replaces a list of columns that is out of date', () => {
    const read = () =>
      all<{ sql: string }>(`select sql from sqlite_master where name = 'search_people_update'`)[0]!
        .sql;
    const right = read();
    db.$client.exec('drop trigger search_people_update');
    db.$client.exec(right.replace('`id`, ', ''));
    expect(read()).not.toBe(right);
    narrowSearchTrigger(db.$client);
    expect(read()).toBe(right);
  });

  it('is only changed once', () => {
    const sql = () =>
      all<{ sql: string }>(`select sql from sqlite_master where name = 'search_people_update'`)[0]!
        .sql;
    const before = sql();
    expect(before).toMatch(/AFTER UPDATE OF .*`first_name`/);
    narrowSearchTrigger(db.$client);
    expect(sql()).toBe(before);
  });
});

describe('reused statements', () => {
  it('give each query its own answer', () => {
    const add = (firstName: string) =>
      db.insert(people).values({ firstName }).returning({ id: people.id }).get().id;
    const [a, b] = [add('Ana'), add('Bo')];
    const name = (id: string) => db.select().from(people).where(eq(people.id, id)).get()?.firstName;
    expect([name(a), name(b), name(a), name('nobody')]).toEqual(['Ana', 'Bo', 'Ana', undefined]);
  });

  it('follow a change to the table', () => {
    const count = () => db.select().from(touches).all().length;
    expect(count()).toBe(0);
    db.$client.exec('alter table touches add column extra text');
    db.insert(touches).values({ kind: 'call', occurredAt: new Date() }).run();
    expect(count()).toBe(1);
    expect(db.select().from(touches).get()?.kind).toBe('call');
  });

  it('still work after a transaction is rolled back', () => {
    const add = (value: string) =>
      db.insert(contactMethods).values({ personId: 'nobody', kind: 'email', value }).run();
    expect(() => db.transaction(() => add('a@b.co'))).toThrow();
    expect(() => add('a@b.co')).toThrow();
    expect(db.select().from(circles).all().length).toBeGreaterThan(0);
  });
});
