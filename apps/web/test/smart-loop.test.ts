import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  contactMethods,
  createDb,
  eq,
  openLoops,
  openSqlite,
  people,
  personTags,
  reminders,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { parseAct, todayIn } from '@crm/core/shared';
import * as m from '../src/server/model/mutations';
import {
  defaultLoopDay,
  listOpenLoops,
  remindLoop,
  reopenLoop,
  resolveLoop,
  scanOpenLoops,
} from '../src/server/model/loops';
import { applyEvenOut, planEvenOut, restoreSnoozes } from '../src/server/model/load';
import {
  applyCadences,
  cadenceSuggestions,
  dismissCadenceSuggestion,
  restoreCadences,
} from '../src/server/model/cadence-fit';
import { cleanupFindings, lastCleanup, runCleanup, undoCleanup } from '../src/server/model/cleanup';
import { actVocabulary, describeAct, resolveTarget, runAct } from '../src/server/model/act';
import { looseSearch } from '../src/server/model/meaning';
import { lastNightly, nightlyPass } from '../src/server/model/nightly';
import { loopSettings, saveLoopSettings } from '../src/server/model/loop-settings';
import { duePeople } from '../src/server/model/today';
import type { Complete, CompleteRequest } from '../src/server/ai/client';
import { aiAct, findLoopsWithClaude, rerankMeaning, widenQuestion } from '../src/server/ai/smart';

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

const NOW = new Date('2026-12-16T12:00:00');
const TODAY = todayIn(undefined, NOW);
const DAY = 864e5;

function fake(answer: unknown) {
  const calls: CompleteRequest[] = [];
  const complete: Complete = async (req) => {
    calls.push(req);
    return typeof answer === 'string' ? answer : JSON.stringify(answer);
  };
  return { complete, calls };
}

const person = (firstName: string, extra: Partial<m.NewPersonInput> = {}) =>
  m.createPerson(db, { firstName, ...extra });

describe('open loops', () => {
  it('finds a promise in a new note, turns it into a reminder, and undoes', () => {
    const sarah = person('Sarah');
    m.createNote(db, { personId: sarah, body: 'Lunch at Nopa. I’ll send her the deck by Friday.' });
    expect(scanOpenLoops(db, NOW, TODAY)).toBe(1);
    // A second scan adds nothing.
    expect(scanOpenLoops(db, new Date(NOW.getTime() + 1000), TODAY)).toBe(0);

    const [loop] = listOpenLoops(db);
    expect(loop).toMatchObject({ title: 'Send Sarah the deck', dueOn: '2026-12-18' });
    expect(loop!.person?.id).toBe(sarah);
    expect(defaultLoopDay(loop!, TODAY)).toBe('2026-12-18');

    const reminderId = remindLoop(db, loop!.id, '2026-12-18');
    expect(listOpenLoops(db)).toEqual([]);
    expect(db.select().from(reminders).where(eq(reminders.id, reminderId)).get()).toMatchObject({
      title: 'Send Sarah the deck',
      personId: sarah,
      dueOn: '2026-12-18',
    });

    reopenLoop(db, loop!.id);
    expect(listOpenLoops(db)).toHaveLength(1);
    expect(
      db.select().from(reminders).where(eq(reminders.id, reminderId)).get()?.deletedAt,
    ).toBeTruthy();
  });

  it('remembers dismissals even when the note is edited', () => {
    const tom = person('Tom');
    const note = m.createNote(db, { personId: tom, body: 'Promised to intro him to Dana.' });
    scanOpenLoops(db, NOW, TODAY);
    const [loop] = listOpenLoops(db);
    resolveLoop(db, loop!.id, 'dismissed');
    m.updateNote(db, note, 'Promised to intro him to Dana. He loved the trip.');
    scanOpenLoops(db, new Date(Date.now() + 60_000), TODAY);
    expect(listOpenLoops(db)).toEqual([]);
  });

  it('reads touch logs too, and follows a merge', () => {
    const a = person('Ana', { email: 'ana@x.io' });
    const b = person('Ana', { email: 'ana@x.io' });
    m.logTouch(db, { personIds: [b], kind: 'call', body: 'I need to book the cabin for March' });
    scanOpenLoops(db, NOW, TODAY);
    expect(listOpenLoops(db)[0]).toMatchObject({ title: 'Book the cabin for March' });
    m.mergePeople(db, a, b, {});
    expect(db.select().from(openLoops).get()?.personId).toBe(a);
  });

  it('keeps Claude’s finds only for entries it was shown', async () => {
    const { complete } = fake({
      loops: [
        { source: 1, title: 'Send Sarah the recruiter’s email', quote: 'asked for', dueOn: null },
        { source: 9, title: 'Made up', quote: 'x', dueOn: null },
      ],
    });
    const found = await findLoopsWithClaude(
      complete,
      [
        {
          kind: 'note',
          id: 'note_1',
          personId: null,
          about: 'Sarah',
          text: 'She asked for my recruiter’s email',
          at: NOW,
        },
      ],
      TODAY,
    );
    expect(found).toEqual([
      expect.objectContaining({
        sourceId: 'note_1',
        title: 'Send Sarah the recruiter’s email',
        foundBy: 'ai',
      }),
    ]);
  });
});

describe('even out the load', () => {
  it('keeps the most overdue today and snoozes the rest onto later days, with undo', () => {
    const ids = Array.from({ length: 8 }, (_, i) => person(`P${i}`, { circleId: 'cir_inner' }));
    // Created long ago, so everyone is overdue.
    db.update(people)
      .set({ createdAt: new Date(NOW.getTime() - 60 * DAY) })
      .run();
    expect(duePeople(db, NOW)).toHaveLength(8);
    const plan = planEvenOut(db, NOW, TODAY, 3);
    expect(plan.moves).toHaveLength(5);
    expect(plan.lastDay).toBe('2026-12-18');

    const before = applyEvenOut(db, plan);
    expect(duePeople(db, NOW)).toHaveLength(3);
    expect(duePeople(db, new Date('2026-12-17T09:00:00'))).toHaveLength(6);

    restoreSnoozes(db, before);
    expect(duePeople(db, NOW)).toHaveLength(8);
    expect(ids).toHaveLength(8);
  });
});

describe('cadences that fit', () => {
  it('suggests, applies, undoes and dismisses', () => {
    const p = person('Weekly', { circleId: 'cir_close' });
    for (let i = 0; i < 6; i++) {
      m.logTouch(db, {
        personIds: [p],
        kind: 'text',
        occurredAt: new Date(NOW.getTime() - (i * 7 + 1) * DAY),
      });
    }
    const [s] = cadenceSuggestions(db, NOW);
    expect(s).toMatchObject({
      personId: p,
      days: 7,
      current: 30,
      direction: 'tighter',
      fromCircle: true,
    });

    const before = applyCadences(db, [{ personId: p, days: 7 }]);
    expect(db.select().from(people).where(eq(people.id, p)).get()?.cadenceDays).toBe(7);
    expect(cadenceSuggestions(db, NOW)).toEqual([]);
    restoreCadences(db, before);
    expect(db.select().from(people).where(eq(people.id, p)).get()?.cadenceDays).toBeNull();

    dismissCadenceSuggestion(db, p, 7);
    expect(cadenceSuggestions(db, NOW)).toEqual([]);
  });

  it('leaves “never nudge” alone', () => {
    const p = person('Quiet');
    m.updatePerson(db, p, { cadenceDays: 0 });
    for (let i = 0; i < 6; i++) {
      m.logTouch(db, {
        personIds: [p],
        kind: 'call',
        occurredAt: new Date(NOW.getTime() - (i * 10 + 1) * DAY),
      });
    }
    expect(cadenceSuggestions(db, NOW)).toEqual([]);
  });
});

describe('nightly clean-up', () => {
  it('formats phones, lowercases emails, trims names, drops repeats, and undoes it all', () => {
    const p = person('Sarah', { phone: '4155550123', email: 'Sarah@Example.com' });
    m.addContact(db, p, { kind: 'phone', value: '+1 415 555 0123' });
    db.update(people).set({ lastName: 'Chen  ' }).where(eq(people.id, p)).run();

    const r = runCleanup(db, NOW);
    expect(r.counts).toEqual({ phones: 1, emails: 1, names: 1, repeats: 1 });
    const rows = db.select().from(contactMethods).where(eq(contactMethods.personId, p)).all();
    expect(rows.map((c) => c.value).sort()).toEqual(['(415) 555-0123', 'sarah@example.com']);
    expect(db.select().from(people).where(eq(people.id, p)).get()?.lastName).toBe('Chen');
    expect(runCleanup(db, new Date(NOW.getTime() + 1000)).changes).toEqual([]);
    // The empty run kept the real one for Undo.
    expect(lastCleanup(db)?.changes.length).toBe(4);

    expect(undoCleanup(db)).toBe(4);
    const back = db.select().from(contactMethods).where(eq(contactMethods.personId, p)).all();
    expect(back.map((c) => c.value).sort()).toEqual([
      '+1 415 555 0123',
      '4155550123',
      'Sarah@Example.com',
    ]);
    expect(db.select().from(people).where(eq(people.id, p)).get()?.lastName).toBe('Chen  ');
    expect(lastCleanup(db)?.undone).toBe(true);
  });

  it('lists certain duplicates and stale records without changing them', () => {
    const a = person('Jo', { email: 'jo@x.io' });
    person('Jo', { email: 'JO@x.io' });
    person('Jo', { lastName: 'Other', email: 'jo@x.io' });
    const old = person('Old');
    db.update(people)
      .set({ createdAt: new Date(NOW.getTime() - 800 * DAY) })
      .where(eq(people.id, old))
      .run();
    m.addReminder(db, { title: 'Ancient', dueOn: '2026-01-01' });
    const f = cleanupFindings(db, NOW, TODAY);
    expect(f.duplicates).toHaveLength(1);
    expect(f.duplicates[0]).toMatchObject({ keepId: a, shared: 'same email' });
    expect(f.stalePeople.map((p) => p.name)).toEqual(['Old']);
    expect(f.staleReminders.map((r) => r.title)).toEqual(['Ancient']);
  });
});

describe('⌘K commands', () => {
  it('finds who a command means, runs it, and undoes it', () => {
    const a = person('Ana', { circleId: 'cir_network', company: 'Stripe' });
    const b = person('Ben', { circleId: 'cir_network' });
    person('Cy', { circleId: 'cir_close', company: 'Stripe' });
    const v = actVocabulary(db);
    expect(v.companies).toContain('Stripe');

    const snooze = parseAct('snooze all Network till January', TODAY, v)!;
    const ids = resolveTarget(db, snooze.target, NOW);
    expect(ids.sort()).toEqual([a, b].sort());
    expect(describeAct(snooze, ids.length)).toBe('Snooze 2 people in Network until Fri, Jan 1');
    const res = runAct(db, snooze, ids);
    expect(res.message).toBe('Snoozed 2 people in Network until Fri, Jan 1.');
    expect(db.select().from(people).where(eq(people.id, a)).get()?.snoozedUntil).toBeTruthy();
    res.undo();
    expect(db.select().from(people).where(eq(people.id, a)).get()?.snoozedUntil).toBeNull();

    const tag = parseAct('tag everyone at Stripe fintech', TODAY, v)!;
    const tagged = runAct(db, tag, resolveTarget(db, tag.target, NOW));
    expect(tagged.count).toBe(2);
    expect(db.select().from(personTags).all()).toHaveLength(2);
    tagged.undo();
    expect(db.select().from(personTags).all()).toHaveLength(0);

    const move = parseAct('move everyone at Stripe to Inner circle', TODAY, v)!;
    const moved = runAct(db, move, resolveTarget(db, move.target, NOW));
    expect(db.select().from(people).where(eq(people.id, a)).get()?.circleId).toBe('cir_inner');
    moved.undo();
    expect(db.select().from(people).where(eq(people.id, a)).get()?.circleId).toBe('cir_network');
  });

  it('checks Claude’s reading against the names the CRM has', async () => {
    person('Ana', { circleId: 'cir_network', company: 'Stripe' });
    const v = actVocabulary(db);
    const base = {
      understood: true,
      verb: 'snooze',
      target: {
        circle: 'network',
        company: null,
        city: null,
        tag: null,
        list: null,
        due: false,
        starred: false,
        neverTouched: false,
      },
      until: '2027-01-04',
      tag: null,
      circle: null,
      cadence: null,
    };
    expect(
      await aiAct(fake(base).complete, 'hush my network folks till after new year', TODAY, v),
    ).toEqual({
      verb: 'snooze',
      target: { circle: 'Network' },
      until: '2027-01-04',
    });
    const unknown = { ...base, target: { ...base.target, circle: 'Board' } };
    expect(await aiAct(fake(unknown).complete, 'x', TODAY, v)).toBeNull();
    expect(await aiAct(fake({ ...base, understood: false }).complete, 'x', TODAY, v)).toBeNull();
  });
});

describe('search by meaning', () => {
  it('finds notes that say it in other words', () => {
    const a = person('Ana');
    const b = person('Ben');
    m.createNote(db, { personId: a, body: 'Thinking about quitting Stripe to start something.' });
    m.createNote(db, { personId: b, body: 'Loves climbing in Yosemite.' });
    m.logTouch(db, {
      personIds: [b],
      kind: 'call',
      body: 'Got laid off last week, interviewing now',
    });
    const hits = looseSearch(db, 'Who was thinking about leaving their job?');
    expect(hits.map((h) => h.people[0]!.name).sort()).toEqual(['Ana', 'Ben']);
    expect(hits.every((h) => !h.text.includes('climbing'))).toBe(true);
  });

  it('keeps only real entries from Claude’s reranking', async () => {
    const a = person('Ana');
    m.createNote(db, { personId: a, body: 'Might quit soon.' });
    const hits = looseSearch(db, 'quit');
    const out = await rerankMeaning(
      fake({
        matches: [
          { entry: 1, why: 'Said she might quit' },
          { entry: 7, why: 'nope' },
        ],
      }).complete,
      'who might quit?',
      hits,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ why: 'Said she might quit' });
    const { complete, calls } = fake({ terms: ['Quit', 'new job', '"x"*'] });
    expect(await widenQuestion(complete, 'who might quit?')).toEqual(['quit', 'new job']);
    expect(calls[0]!.prompt).toBe('who might quit?');
  });
});

describe('nightly pass', () => {
  it('cleans, finds loops and (when asked) evens out, then records what it did', async () => {
    const p = person('Sarah', { phone: '4155550123', circleId: 'cir_inner' });
    m.createNote(db, { personId: p, body: 'I will call her back about the job.' });
    saveLoopSettings(db, { autoEvenOut: true, perDay: 1 });
    expect(loopSettings(db)).toMatchObject({ perDay: 1, autoEvenOut: true, nightlyCleanup: true });
    const { complete } = fake({ loops: [] });
    const s = await nightlyPass(db, NOW, TODAY, complete);
    expect(s).toMatchObject({ cleaned: 1, loops: 1, aiLoops: 0, evenedOut: 0, day: TODAY });
    expect(lastNightly(db)?.day).toBe(TODAY);
  });

  it('carries on when Claude fails', async () => {
    const complete: Complete = async () => {
      throw new Error('offline');
    };
    m.createNote(db, { personId: person('Ana'), body: 'She asked for the recruiter’s email.' });
    const s = await nightlyPass(db, NOW, TODAY, complete);
    expect(s.aiError).toBe('offline');
  });
});
