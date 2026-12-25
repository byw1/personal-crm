import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  eq,
  notes,
  openSqlite,
  people,
  reminders,
  touches,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { parseCapture } from '@crm/core/shared';
import * as m from '../src/server/model/mutations';
import { commitCapture, resolveCapture } from '../src/server/model/capture';
import {
  duePeople,
  dueReminders,
  recentActivity,
  reviewQueue,
  reviewStatus,
  upcomingDates,
} from '../src/server/model/today';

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

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00');
// These tests are about that day, whatever day it is now.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => void vi.useRealTimers());
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 864e5);
const person = (id: string) => db.select().from(people).where(eq(people.id, id)).get()!;

/** Someone added long ago, so a missing touch counts as overdue. */
function add(firstName: string, extra: Partial<typeof people.$inferInsert> = {}) {
  const id = m.createPerson(db, { firstName, lastName: extra.lastName ?? null });
  db.update(people)
    .set({ createdAt: daysAgo(400), ...extra })
    .where(eq(people.id, id))
    .run();
  return id;
}

describe('who is due', () => {
  it('uses circle cadences, the person’s own override, and snoozes', () => {
    const inner = add('Ines', { circleId: 'cir_inner' }); // 14 days
    const close = add('Cole', { circleId: 'cir_close' }); // 30 days
    const never = add('Nev', { circleId: 'cir_inner', cadenceDays: 0 });
    const acq = add('Aki', { circleId: 'cir_acquaintance' });
    const snoozed = add('Sam', { circleId: 'cir_inner', snoozedUntil: daysAgo(-3) });
    m.logTouch(db, { personIds: [inner], kind: 'call', occurredAt: daysAgo(20) });
    m.logTouch(db, { personIds: [close], kind: 'call', occurredAt: daysAgo(26) });

    const due = duePeople(db, NOW).map((p) => p.id);
    expect(due).toEqual([inner]);
    const withSoon = duePeople(db, NOW, { soon: true }).map((p) => p.id);
    expect(withSoon).toEqual([inner, close]);
    expect(withSoon).not.toContain(never);
    expect(withSoon).not.toContain(acq);
    expect(withSoon).not.toContain(snoozed);
  });

  it('one-tap log and snooze take someone off the list', () => {
    const a = add('Ana', { circleId: 'cir_inner' });
    const b = add('Ben', { circleId: 'cir_inner' });
    expect(duePeople(db, NOW)).toHaveLength(2);
    m.logTouch(db, { personIds: [a], kind: 'text' });
    m.snoozePerson(db, b, '2026-12-21');
    expect(duePeople(db, new Date())).toHaveLength(0);
    expect(person(b).snoozedUntil?.getDate()).toBe(21);
    m.snoozePerson(db, b, null);
    expect(person(b).snoozedUntil).toBeNull();
  });

  it('circle cadence changes apply to everyone in it', () => {
    const a = add('Ana', { circleId: 'cir_network' });
    m.logTouch(db, { personIds: [a], kind: 'meet', occurredAt: daysAgo(40) });
    expect(duePeople(db, NOW)).toHaveLength(0);
    m.updateCircle(db, 'cir_network', { cadenceDays: 30 });
    expect(duePeople(db, NOW).map((p) => p.id)).toEqual([a]);
    expect(() => m.updateCircle(db, 'cir_network', { cadenceDays: -1 })).toThrow(m.InputError);
    expect(() => m.updateCircle(db, 'cir_network', { name: ' ' })).toThrow(m.InputError);
  });
});

describe('reminders', () => {
  it('shows overdue and today, hides snoozed until the snooze ends', () => {
    const a = add('Ana');
    const late = m.addReminder(db, { personId: a, title: 'Send deck', dueOn: '2026-12-10' });
    m.addReminder(db, { personId: a, title: 'Later', dueOn: '2026-12-20' });
    const snoozed = m.addReminder(db, { title: 'Snoozed', dueOn: '2026-12-14' });
    m.snoozeReminder(db, snoozed, '2026-12-17');
    expect(dueReminders(db, TODAY).map((r) => [r.title, r.lateBy])).toEqual([['Send deck', 5]]);
    expect(dueReminders(db, '2026-12-17').map((r) => r.title)).toEqual(['Send deck', 'Snoozed']);
    m.completeReminder(db, late, TODAY);
    expect(dueReminders(db, TODAY)).toHaveLength(0);
  });

  it('a repeating reminder comes back, and undo removes the copy', () => {
    const id = m.addReminder(db, { title: 'Call mom', dueOn: '2026-12-13', repeat: 'weekly' });
    const next = m.completeReminder(db, id, TODAY);
    const row = db.select().from(reminders).where(eq(reminders.id, next!)).get()!;
    expect(row.dueOn).toBe('2026-12-20');
    expect(row.repeat).toBe('weekly');
    m.reopenReminder(db, id, next);
    expect(db.select().from(reminders).all()).toHaveLength(1);
    expect(dueReminders(db, TODAY)).toHaveLength(1);
  });
});

describe('Today extras', () => {
  it('lists birthdays in the next two weeks and recent activity', () => {
    const a = add('Ana');
    m.addImportantDate(db, a, { kind: 'birthday', month: 12, day: 20, year: 1990 });
    m.addImportantDate(db, a, { kind: 'anniversary', month: 2, day: 1, remindDaysBefore: 60 });
    m.addImportantDate(db, a, { kind: 'other', label: 'Far', month: 6, day: 1 });
    const d = upcomingDates(db, TODAY);
    expect(d.map((x) => [x.kind, x.daysAway])).toEqual([
      ['birthday', 5],
      ['anniversary', 48],
    ]);
    m.logTouch(db, { personIds: [a], kind: 'call', occurredAt: daysAgo(1) });
    m.createNote(db, { body: 'Moving', personId: a });
    const recent = recentActivity(db, new Date());
    expect(recent.map((r) => r.type).sort()).toEqual(['note', 'touch']);
  });

  it('finds dates over New Year and at the end of a short month', () => {
    const a = add('Ana');
    for (const [month, day] of [
      [12, 31],
      [1, 5],
      [1, 20],
      [2, 29],
      [2, 28],
      [12, 1],
    ] as const)
      m.addImportantDate(db, a, { kind: 'birthday', month, day });
    const on = (today: string, days: number) =>
      upcomingDates(db, today, days).map((d) => [d.month, d.day, d.daysAway]);
    expect(on('2026-12-28', 14)).toEqual([
      [12, 31, 3],
      [1, 5, 8],
    ]);
    // 2027 has no 29 February: it's kept on the 28th.
    expect(on('2027-02-20', 8).sort()).toEqual([
      [2, 28, 8],
      [2, 29, 8],
    ]);
    expect(on('2026-12-15', 365)).toHaveLength(6);
  });

  it('the review queue carries talking points and contact details', () => {
    const a = add('Ana', { circleId: 'cir_inner' });
    m.addContact(db, a, { kind: 'phone', value: '512 555 0100' });
    m.addTalkingPoint(db, a, 'Ask about Lisbon');
    const { queue: q, more } = reviewQueue(db, NOW);
    expect(more).toBe(0);
    expect(q[0]?.points.map((p) => p.body)).toEqual(['Ask about Lisbon']);
    expect(q[0]?.phone).toBe('512 555 0100');
    expect(reviewStatus(db, NOW).due).toBe(true);
    m.markReviewFinished(db, NOW);
    expect(reviewStatus(db, NOW)).toMatchObject({ due: false, daysSince: 0 });
  });
});

describe('quick capture', () => {
  it('finds Sarah at Stripe over another Sarah, logs a meet and adds a follow-up', () => {
    const other = m.createPerson(db, { firstName: 'Sarah', company: 'Acme' });
    const sarah = m.createPerson(db, { firstName: 'Sarah', lastName: 'Chen', company: 'Stripe' });
    const parsed = parseCapture('Coffee with Sarah from Stripe, follow up in 2 weeks', TODAY);
    const prev = resolveCapture(db, parsed);
    expect(prev.names[0]?.pick).toBe(sarah);
    expect(prev.names[0]?.ambiguous).toBe(false);
    expect(prev.names[0]?.candidates.map((c) => c.id)).toEqual([sarah, other]);

    const res = commitCapture(db, { ...parsed, people: [{ id: sarah }] });
    expect(res.touchId).toBeTruthy();
    expect(person(sarah).lastTouchAt).not.toBeNull();
    const rem = db.select().from(reminders).where(eq(reminders.id, res.reminderId!)).get()!;
    expect(rem).toMatchObject({
      personId: sarah,
      dueOn: '2026-12-29',
      title: 'Follow up with Sarah',
    });
    expect(db.select().from(touches).get()?.body).toContain('Coffee with Sarah');
  });

  it('adds someone new at the named company, and keeps a plain line as a note', () => {
    const parsed = parseCapture('Lunch with Priya Raman from Figma', TODAY);
    const prev = resolveCapture(db, parsed);
    expect(prev.names[0]?.pick).toBeNull();
    const res = commitCapture(db, {
      ...parsed,
      people: [{ firstName: 'Priya', lastName: 'Raman' }],
    });
    expect(res.created).toHaveLength(1);
    expect(person(res.created[0]!)).toMatchObject({ lastName: 'Raman', source: 'capture' });

    const tom = m.createPerson(db, { firstName: 'Tom' });
    const note = commitCapture(db, {
      ...parseCapture('Tom is moving to Austin', TODAY),
      people: [{ id: tom }, { id: res.created[0]! }],
    });
    const body = db.select().from(notes).where(eq(notes.id, note.noteId!)).get()!.body;
    expect(body).toMatch(/^Tom is moving to Austin\n\nWith @\[Priya Raman\]\(per_/);
    expect(() => commitCapture(db, { ...parsed, people: [] })).toThrow(m.InputError);
  });

  it('won’t guess a match at another company', () => {
    m.createPerson(db, { firstName: 'Sarah', company: 'Acme' });
    const prev = resolveCapture(db, parseCapture('Coffee with Sarah from Stripe', TODAY));
    expect(prev.names[0]?.pick).toBeNull();
    expect(prev.names[0]?.candidates).toHaveLength(1);
  });
});
