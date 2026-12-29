import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  eq,
  openSqlite,
  people,
  personTags,
  reminders,
  tags,
  touchPeople,
  upgradeOpen,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import * as intake from '../src/server/model/intake';
import { moveToTrash } from '../src/server/model/trash';
import { dueReminders } from '../src/server/model/today';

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

const TODAY = '2026-12-16';

describe('event mode', () => {
  it('starts one event at a time', () => {
    const a = intake.startEvent(db, { name: 'Config 2026', today: TODAY });
    expect(intake.activeEvent(db)?.id).toBe(a.id);
    const b = intake.startEvent(db, { name: '  Web Summit ', today: TODAY });
    expect(b.name).toBe('Web Summit');
    expect(intake.activeEvent(db)?.id).toBe(b.id);
    expect(intake.getEvent(db, a.id)?.endedAt).toBeTruthy();
    intake.endEvent(db, b.id);
    expect(intake.activeEvent(db)).toBeNull();
    intake.resumeEvent(db, a.id);
    expect(intake.activeEvent(db)?.id).toBe(a.id);
  });

  it('refuses an empty name', () => {
    expect(() => intake.startEvent(db, { name: '  ', today: TODAY })).toThrow(m.InputError);
  });

  it('adds people tagged with the event, with how you met, a note and follow-ups', () => {
    const ev = intake.startEvent(db, { name: 'Config', today: TODAY });
    const { id, followUps } = intake.addEventPerson(
      db,
      ev.id,
      {
        firstName: 'Jess',
        lastName: 'Park',
        company: 'Figma',
        words: 'climber, moving to Austin',
        phone: '+1 415 555 0100',
      },
      TODAY,
    );
    expect(followUps).toBe(3);
    const p = db.select().from(people).where(eq(people.id, id)).get()!;
    expect(p).toMatchObject({ howWeMet: 'Met at Config', metOn: TODAY, source: 'event' });
    const tagNames = db
      .select({ name: tags.name })
      .from(personTags)
      .innerJoin(tags, eq(tags.id, personTags.tagId))
      .where(eq(personTags.personId, id))
      .all()
      .map((t) => t.name);
    expect(tagNames).toEqual(['Config']);
    expect(intake.eventPeople(db, intake.getEvent(db, ev.id)!).map((x) => x.name)).toEqual([
      'Jess Park',
    ]);
    expect(intake.eventTagId(db, ev)).toBeTruthy();

    // The morning after: one thank-you due, with the event in the draft and the phone to text.
    expect(intake.followUpQueue(db, TODAY)).toHaveLength(0);
    const q = intake.followUpQueue(db, '2026-12-17');
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({
      step: 'thanks',
      phone: '+1 415 555 0100',
      event: { name: 'Config' },
    });
    expect(q[0]!.draft).toContain('Config');
    expect(intake.followUpQueue(db, '2026-12-17', { eventId: 'evt_other' })).toHaveLength(0);
    // They're ordinary reminders too, so Today shows them.
    expect(dueReminders(db, '2026-12-17').map((r) => r.title)).toEqual(['Send Jess a thank-you']);
  });

  it('skips follow-ups when the event says so', () => {
    const ev = intake.startEvent(db, { name: 'Meetup', today: TODAY, followUps: false });
    expect(intake.addEventPerson(db, ev.id, { firstName: 'Ana' }, TODAY).followUps).toBe(0);
    expect(db.select().from(reminders).all()).toHaveLength(0);
  });

  it('adds nothing when the event is gone or the name is empty', () => {
    expect(() => intake.addEventPerson(db, 'evt_nope', { firstName: 'Ana' }, TODAY)).toThrow(
      m.InputError,
    );
    const ev = intake.startEvent(db, { name: 'Meetup', today: TODAY });
    expect(() => intake.addEventPerson(db, ev.id, { firstName: ' ' }, TODAY)).toThrow(m.InputError);
    expect(db.select().from(people).all()).toHaveLength(0);
    expect(intake.getEvent(db, ev.id)!.personIds).toEqual([]);
  });

  it('leaves trashed people out', () => {
    const ev = intake.startEvent(db, { name: 'Config', today: TODAY });
    const { id } = intake.addEventPerson(db, ev.id, { firstName: 'Jess' }, TODAY);
    moveToTrash(db, 'person', id);
    expect(intake.eventPeople(db, intake.getEvent(db, ev.id)!)).toEqual([]);
    expect(intake.followUpQueue(db, '2026-12-30')).toEqual([]);
  });
});

describe('follow-up sequences', () => {
  it('starts once per person and stops cleanly', () => {
    const id = m.createPerson(db, { firstName: 'Tom', email: 'tom@example.com' });
    expect(intake.startFollowUps(db, id, TODAY)).toBe(3);
    expect(intake.startFollowUps(db, id, TODAY)).toBe(0);
    expect(intake.hasFollowUps(db, id)).toBe(true);
    const later = intake.followUpQueue(db, '2027-03-01');
    expect(later.map((q) => q.step)).toEqual(['thanks', 'checkin', 'coffee']);
    expect(later[0]!.email).toBe('tom@example.com');
    expect(intake.stopFollowUps(db, id)).toBe(3);
    expect(intake.hasFollowUps(db, id)).toBe(false);
    expect(intake.followUpQueue(db, '2027-03-01')).toEqual([]);
    // After stopping, a new sequence can start.
    expect(intake.startFollowUps(db, id, TODAY)).toBe(3);
  });

  it('marking sent logs a touch and ticks the reminder off; skipping only ticks it off', () => {
    const id = m.createPerson(db, { firstName: 'Tom' });
    intake.startFollowUps(db, id, TODAY);
    const [thanks, checkin] = intake.followUpQueue(db, '2027-01-10');
    const { touchId } = intake.completeFollowUp(db, thanks!.reminderId, '2027-01-10', {
      kind: 'text',
      body: 'Great meeting you!',
    });
    expect(touchId).toBeTruthy();
    expect(db.select().from(touchPeople).where(eq(touchPeople.personId, id)).all()).toHaveLength(1);
    expect(db.select().from(people).where(eq(people.id, id)).get()!.lastTouchAt).toBeTruthy();
    expect(intake.completeFollowUp(db, checkin!.reminderId, '2027-01-10', null).touchId).toBeNull();
    expect(db.select().from(touchPeople).all()).toHaveLength(1);
    expect(intake.followUpQueue(db, '2027-01-10')).toEqual([]);
    expect(() => intake.completeFollowUp(db, 'rem_nope', TODAY, null)).toThrow(m.InputError);
  });

  it('ignores ordinary reminders', () => {
    const id = m.createPerson(db, { firstName: 'Tom' });
    m.addReminder(db, { personId: id, title: 'Send deck', dueOn: TODAY });
    expect(intake.followUpQueue(db, TODAY)).toEqual([]);
    expect(intake.hasFollowUps(db, id)).toBe(false);
  });
});
