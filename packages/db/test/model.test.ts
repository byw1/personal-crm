import { describe, it, expect, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { openSqlite, createDb, type Database } from '../src/client';
import { upgradeOpen } from '../src/upgrade';
import { searchIndex, toFtsQuery } from '../src/search';
import { enqueueJob, claimJob, completeJob, failJob } from '../src/jobs';
import {
  companies,
  contactMethods,
  importantDates,
  notes,
  noteMentions,
  people,
  positions,
  relationships,
} from '../src/schema';

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

describe('search index', () => {
  it('finds people by name prefix, email, city and employer', () => {
    const co = db
      .insert(companies)
      .values({ name: 'Stripe', domain: 'stripe.com' })
      .returning()
      .get();
    const sarah = db
      .insert(people)
      .values({ firstName: 'Sarah', lastName: 'Lindqvist', city: 'Austin' })
      .returning()
      .get();
    db.insert(contactMethods)
      .values({
        personId: sarah.id,
        kind: 'email',
        value: 'sarah@hey.com',
        normalized: 'sarah@hey.com',
      })
      .run();
    db.insert(positions).values({ personId: sarah.id, companyId: co.id, title: 'Engineer' }).run();

    const ids = (q: string) => searchIndex(db, q, { kinds: ['person'] }).map((h) => h.id);
    expect(ids('sar')).toEqual([sarah.id]);
    expect(ids('lindq')).toEqual([sarah.id]);
    expect(ids('austin')).toEqual([sarah.id]);
    expect(ids('hey.com')).toEqual([sarah.id]);
    expect(ids('sarah stripe')).toEqual([sarah.id]);
    expect(ids('sarah google')).toEqual([]);

    // A company rename reaches the people who work there.
    db.update(companies).set({ name: 'Stripe Inc Payments' }).where(eq(companies.id, co.id)).run();
    expect(ids('payments')).toEqual([sarah.id]);
  });

  it('ignores accents and leaves out archived and trashed records', () => {
    const p = db.insert(people).values({ firstName: 'José' }).returning().get();
    expect(searchIndex(db, 'jose').map((h) => h.id)).toEqual([p.id]);
    db.update(people).set({ archivedAt: new Date() }).where(eq(people.id, p.id)).run();
    expect(searchIndex(db, 'jose')).toEqual([]);
  });

  it('indexes notes with their subject', () => {
    const p = db.insert(people).values({ firstName: 'Ana' }).returning().get();
    const n = db
      .insert(notes)
      .values({ personId: p.id, body: 'Training for the **Boston marathon**' })
      .returning()
      .get();
    const [hit] = searchIndex(db, 'marath');
    expect(hit).toMatchObject({ kind: 'note', id: n.id, parentId: p.id });
    // The snippet comes from the note's text (notes have no title).
    expect(hit!.snippet).toContain('[marathon]');
    db.delete(notes).where(eq(notes.id, n.id)).run();
    expect(searchIndex(db, 'marath')).toEqual([]);
  });

  it('builds safe queries from anything typed', () => {
    expect(toFtsQuery('  ')).toBeNull();
    expect(toFtsQuery('a "b" OR c*')).toBe('"a"* "b"* "OR"* "c"*');
    expect(() => searchIndex(db, 'NEAR( ") AND')).not.toThrow();
  });
});

describe('constraints', () => {
  it('removes a person’s details with them, and unhooks who they introduced', () => {
    const intro = db.insert(people).values({ firstName: 'Intro' }).returning().get();
    const p = db
      .insert(people)
      .values({ firstName: 'Pat', introducedById: intro.id })
      .returning()
      .get();
    db.insert(importantDates)
      .values({ personId: intro.id, kind: 'birthday', month: 2, day: 29 })
      .run();
    const n = db.insert(notes).values({ body: 'hi' }).returning().get();
    db.insert(noteMentions).values({ noteId: n.id, personId: intro.id }).run();

    db.delete(people).where(eq(people.id, intro.id)).run();
    expect(db.select().from(importantDates).all()).toEqual([]);
    expect(db.select().from(noteMentions).all()).toEqual([]);
    expect(db.select().from(people).where(eq(people.id, p.id)).get()?.introducedById).toBeNull();
  });

  it('rejects impossible dates and one-sided relationships', () => {
    const p = db.insert(people).values({ firstName: 'Pat' }).returning().get();
    expect(() =>
      db
        .insert(importantDates)
        .values({ personId: p.id, kind: 'birthday', month: 13, day: 1 })
        .run(),
    ).toThrow(/CHECK/);
    expect(() => db.insert(relationships).values({ personId: p.id, kind: 'friend' }).run()).toThrow(
      /CHECK/,
    );
    expect(() =>
      db.insert(relationships).values({ personId: p.id, kind: 'child', relatedName: 'Mia' }).run(),
    ).not.toThrow();
  });
});

describe('jobs', () => {
  it('claims due jobs once, retries failures, and dedupes', () => {
    const id = enqueueJob(db, 'backup', { where: 'x' }, { dedupeKey: 'backup:nightly' });
    expect(id).toBeTruthy();
    expect(enqueueJob(db, 'backup', null, { dedupeKey: 'backup:nightly' })).toBeNull();
    enqueueJob(db, 'later', null, { runAt: new Date(Date.now() + 60_000) });

    const job = claimJob(db);
    expect(job).toMatchObject({ id, kind: 'backup', payload: { where: 'x' }, attempts: 1 });
    expect(claimJob(db)).toBeNull(); // locked, and the other isn't due

    failJob(db, id!, 'disk full', 1);
    expect(claimJob(db)).toBeNull(); // backing off
    const retry = claimJob(db, { now: new Date(Date.now() + 2 * 60_000), kinds: ['backup'] });
    expect(retry?.id).toBe(id);
    completeJob(db, id!);
    expect(claimJob(db, { now: new Date(Date.now() + 10 * 60_000), kinds: ['backup'] })).toBeNull();
  });
});
