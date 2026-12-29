import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  autoTouches,
  circles,
  createDb,
  eq,
  isNull,
  openSqlite,
  people,
  syncSuggestions,
  touchPeople,
  touches,
  upgradeOpen,
  asc,
  and,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import {
  commsStatus,
  dismissWaiting,
  finishCapture,
  handleKey,
  ingestComms,
  restoreWaiting,
  waitingOnYou,
} from '../src/server/model/messages';
import {
  applyCircleMoves,
  groupMoves,
  restMoves,
  restoreCircles,
  suggestCircles,
} from '../src/server/model/circle-suggest';
import { acceptSuggestion, pendingCounts, pendingSuggestions } from '../src/server/model/sync';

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

// Local noon, so "today" is the same day in any time zone the tests run in.
const NOW = new Date(2026, 11, 15, 12, 0, 0);
const day = (offset: number) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + offset);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const at = (offset: number, hour = 10) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + offset);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

function person(firstName: string, phone?: string, email?: string): string {
  const id = m.createPerson(db, { firstName, lastName: 'Test' });
  if (phone) m.addContact(db, id, { kind: 'phone', value: phone, label: null, isPrimary: true });
  if (email) m.addContact(db, id, { kind: 'email', value: email, label: null, isPrimary: false });
  return id;
}

function touchesOf(personId: string) {
  return db
    .select({
      id: touches.id,
      kind: touches.kind,
      body: touches.body,
      deletedAt: touches.deletedAt,
    })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(and(eq(touchPeople.personId, personId), isNull(touches.deletedAt)))
    .all();
}

describe('handleKey', () => {
  it('matches phones on the last 10 digits and emails lowercased', () => {
    expect(handleKey('+1 (512) 555-0100')).toBe('phone:5125550100');
    expect(handleKey('5125550100')).toBe('phone:5125550100');
    expect(handleKey('Sam@Example.com')).toBe('email:sam@example.com');
    expect(handleKey('12345')).toBeNull(); // short code
    expect(handleKey('urn:biz:abc')).toBeNull();
    expect(handleKey('')).toBeNull();
  });
});

describe('texts become touches', () => {
  it('logs one "text" touch per day you wrote, and none for days only they wrote', () => {
    const sam = person('Sam', '+1 512 555 0100');
    const r = ingestComms(
      db,
      {
        days: [
          {
            handle: '+15125550100',
            day: day(-1),
            channel: 'message',
            inbound: 3,
            outbound: 2,
            firstOutAt: at(-1, 9),
          },
          { handle: '+15125550100', day: day(-2), channel: 'message', inbound: 4, outbound: 0 },
        ],
      },
      { now: NOW },
    );
    expect(r.touches).toBe(1);
    const t = touchesOf(sam);
    expect(t).toHaveLength(1);
    expect(t[0]!.kind).toBe('text');
    expect(t[0]!.body).toBe('From Messages: 2 sent, 3 received.');
    const p = db.select().from(people).where(eq(people.id, sam)).get()!;
    expect(p.lastTouchAt?.toISOString()).toBe(at(-1, 9));
  });

  it('is safe to run twice and updates the counts', () => {
    const sam = person('Sam', '5125550100');
    const send = (outbound: number) =>
      ingestComms(
        db,
        {
          days: [{ handle: '+15125550100', day: day(0), channel: 'message', inbound: 1, outbound }],
        },
        { now: NOW },
      );
    send(1);
    const second = send(5);
    expect(second.touches).toBe(0);
    const t = touchesOf(sam);
    expect(t).toHaveLength(1);
    expect(t[0]!.body).toBe('From Messages: 5 sent, 1 received.');
  });

  it('keeps a deleted auto touch deleted', () => {
    const sam = person('Sam', '5125550100');
    const payload = {
      days: [
        { handle: '5125550100', day: day(0), channel: 'message' as const, inbound: 0, outbound: 1 },
      ],
    };
    ingestComms(db, payload, { now: NOW });
    m.deleteTouch(db, touchesOf(sam)[0]!.id);
    ingestComms(db, payload, { now: NOW });
    expect(touchesOf(sam)).toHaveLength(0);
  });

  it('leaves a day alone when you logged the texting yourself', () => {
    const sam = person('Sam', '5125550100');
    m.logTouch(db, {
      personIds: [sam],
      kind: 'text',
      occurredAt: new Date(at(0, 8)),
      body: 'mine',
    });
    ingestComms(
      db,
      {
        days: [{ handle: '5125550100', day: day(0), channel: 'message', inbound: 2, outbound: 2 }],
      },
      { now: NOW },
    );
    expect(touchesOf(sam).map((t) => t.body)).toEqual(['mine']);
  });

  it('only logs touches from 30 days before the first sync', () => {
    const sam = person('Sam', '5125550100');
    const r = ingestComms(
      db,
      {
        days: [
          { handle: '5125550100', day: day(-200), channel: 'message', inbound: 2, outbound: 2 },
          { handle: '5125550100', day: day(-10), channel: 'message', inbound: 2, outbound: 2 },
        ],
      },
      { now: NOW },
    );
    expect(r.days).toBe(2); // both kept for circles
    expect(r.touches).toBe(1);
    expect(touchesOf(sam)).toHaveLength(1);
  });

  it('adds up one phone written two ways in the same sync', () => {
    const sam = person('Sam', '5125550100');
    ingestComms(
      db,
      {
        days: [
          { handle: '+15125550100', day: day(0), channel: 'message', inbound: 1, outbound: 2 },
          { handle: '5125550100', day: day(0), channel: 'message', inbound: 3, outbound: 1 },
        ],
      },
      { now: NOW },
    );
    expect(touchesOf(sam)[0]!.body).toBe('From Messages: 3 sent, 4 received.');
  });

  it('ignores people not in the CRM and bad rows', () => {
    const r = ingestComms(
      db,
      {
        days: [
          { handle: '+19995550000', day: day(0), channel: 'message', inbound: 1, outbound: 1 },
          { handle: '', day: day(0), channel: 'message', inbound: 1, outbound: 1 },
          { handle: '5125550100', day: 'yesterday', channel: 'message', inbound: 1, outbound: 1 },
        ],
      },
      { now: NOW },
    );
    expect(r).toMatchObject({ days: 1, touches: 0 });
  });
});

describe('calls become touches', () => {
  it('logs calls that connected, once', () => {
    const sam = person('Sam', '5125550100');
    const calls = [
      {
        id: 'c1',
        handle: '+15125550100',
        at: at(-1),
        seconds: 600,
        outgoing: true,
        answered: true,
      },
      {
        id: 'c2',
        handle: '+15125550100',
        at: at(-2),
        seconds: 0,
        outgoing: false,
        answered: false,
      },
      {
        id: 'c3',
        handle: '+15125550100',
        at: at(-3),
        seconds: 125,
        outgoing: false,
        answered: true,
        video: true,
      },
    ];
    expect(ingestComms(db, { calls }, { now: NOW }).touches).toBe(2);
    expect(ingestComms(db, { calls }, { now: NOW }).touches).toBe(0);
    const t = touchesOf(sam);
    expect(t.map((x) => x.kind).sort()).toEqual(['call', 'video']);
    expect(t.find((x) => x.kind === 'call')!.body).toBe('Call, outgoing, 10 min.');
    expect(db.select().from(autoTouches).all()).toHaveLength(2);
  });
});

describe('waiting on you', () => {
  it('lists people whose last message came after yours, newest first', () => {
    const sam = person('Sam', '5125550100');
    const ana = person('Ana', undefined, 'ana@example.com');
    person('Bo', '5125550111');
    ingestComms(
      db,
      {
        threads: [
          {
            handle: '+15125550100',
            lastInAt: at(-1),
            lastOutAt: at(-2),
            lastInPreview: 'Dinner Friday?\nlet me know',
          },
          { handle: 'ANA@example.com', lastInAt: at(-3), lastInKind: 'missed_call' },
          { handle: '5125550111', lastInAt: at(-3), lastOutAt: at(-1) }, // answered
          { handle: '+19995550000', lastInAt: at(-1) }, // not in the CRM
        ],
      },
      { now: NOW },
    );
    const w = waitingOnYou(db, NOW);
    expect(w.map((x) => x.personId)).toEqual([sam, ana]);
    expect(w[0]!.preview).toBe('Dinner Friday?');
    expect(w[0]!.address).toBe('5125550100');
    expect(w[1]!.kind).toBe('missed_call');
    expect(commsStatus(db).waiting).toBe(2);
  });

  it('drops someone once you reply, log a touch, or say Done (and Undo brings them back)', () => {
    const sam = person('Sam', '5125550100', 'sam@example.com');
    const ana = person('Ana', '5125550122');
    const bo = person('Bo', '5125550133');
    ingestComms(
      db,
      {
        threads: [
          { handle: '5125550100', lastInAt: at(-2) },
          { handle: '5125550122', lastInAt: at(-2) },
          { handle: '5125550133', lastInAt: at(-2) },
        ],
      },
      { now: NOW },
    );
    // Sam: you answered by email.
    ingestComms(db, { threads: [{ handle: 'sam@example.com', lastOutAt: at(-1) }] }, { now: NOW });
    // Ana: you logged a call.
    m.logTouch(db, { personIds: [ana], kind: 'call', occurredAt: new Date(at(-1)) });
    expect(waitingOnYou(db, NOW).map((x) => x.personId)).toEqual([bo]);
    const before = dismissWaiting(db, bo, NOW);
    expect(waitingOnYou(db, NOW)).toEqual([]);
    restoreWaiting(db, before);
    expect(waitingOnYou(db, NOW).map((x) => x.personId)).toEqual([bo]);
    // A new message after Done brings them back too.
    dismissWaiting(db, bo, new Date(at(-1)));
    ingestComms(db, { threads: [{ handle: '5125550133', lastInAt: at(0, 11) }] }, { now: NOW });
    expect(waitingOnYou(db, NOW).map((x) => x.personId)).toEqual([bo]);
    void sam;
  });

  it('never moves a thread backwards', () => {
    person('Sam', '5125550100');
    ingestComms(
      db,
      { threads: [{ handle: '5125550100', lastInAt: at(-1), lastInPreview: 'new' }] },
      { now: NOW },
    );
    ingestComms(
      db,
      { threads: [{ handle: '5125550100', lastInAt: at(-5), lastInPreview: 'old' }] },
      { now: NOW },
    );
    expect(waitingOnYou(db, NOW)[0]!.preview).toBe('new');
  });

  it('forgets messages older than 30 days', () => {
    person('Sam', '5125550100');
    ingestComms(db, { threads: [{ handle: '5125550100', lastInAt: at(-45) }] }, { now: NOW });
    expect(waitingOnYou(db, NOW)).toEqual([]);
  });
});

describe('text your CRM', () => {
  it('turns notes to yourself into capture suggestions, once', () => {
    const r = ingestComms(
      db,
      {
        captures: [
          { id: 'g1', at: at(0, 9), text: 'Met Jess at Blue Bottle, moving to Austin' },
          { id: 'g2', at: at(0, 9), text: 'met jess at blue bottle,  moving to Austin' }, // the received copy
          { id: 'g3', at: at(-10), text: 'too old' },
          { id: 'g4', at: at(0, 9), text: '   ' },
        ],
      },
      { now: NOW },
    );
    expect(r.captures).toBe(1);
    expect(
      ingestComms(db, { captures: [{ id: 'g1', at: at(0, 9), text: 'x' }] }, { now: NOW }).captures,
    ).toBe(0);
    const [s] = pendingSuggestions(db, 'capture');
    expect(s!.payload.text).toBe('Met Jess at Blue Bottle, moving to Austin');
    expect(pendingCounts(db).capture).toBe(1);
    expect(() => acceptSuggestion(db, s!.id)).toThrow(m.InputError);
    expect(finishCapture(db, s!.id, { now: NOW })).toBe(true);
    expect(pendingCounts(db).capture).toBe(0);
    expect(
      db.select().from(syncSuggestions).where(eq(syncSuggestions.id, s!.id)).get()!.status,
    ).toBe('accepted');
  });
});

describe('circle suggestions', () => {
  it('ranks by real contact and suggests moves, which Undo reverses', () => {
    const tiers = db.select().from(circles).orderBy(asc(circles.sort)).all();
    expect(tiers.length).toBeGreaterThanOrEqual(3);
    const best = person('Best', '5125550100');
    const often = person('Often', '5125550122');
    const once = person('Once', '5125550133');
    const never = person('Never', '5125550144');
    m.setPersonCircle(db, never, tiers[0]!.id);
    m.setPersonCircle(db, best, tiers[2]!.id);
    const days = [];
    for (let i = 1; i <= 40; i++)
      days.push({
        handle: '5125550100',
        day: day(-i),
        channel: 'message' as const,
        inbound: 5,
        outbound: 5,
      });
    for (let i = 1; i <= 3; i++)
      days.push({
        handle: '5125550122',
        day: day(-i * 7),
        channel: 'message' as const,
        inbound: 1,
        outbound: 1,
      });
    ingestComms(db, { days }, { now: NOW });
    m.logTouch(db, { personIds: [once], kind: 'meet', occurredAt: new Date(at(-200)) });

    const s = suggestCircles(db, NOW, { inner: 1, close: 5 });
    expect(s.usedMessages).toBe(true);
    const to = new Map(s.moves.map((x) => [x.personId, x.toId]));
    expect(to.get(best)).toBe(tiers[0]!.id);
    expect(to.get(often)).toBe(tiers[1]!.id);
    expect(to.get(once)).toBe(tiers[2]!.id);
    expect(to.has(never)).toBe(false); // no contact: left alone
    expect(s.moves.find((x) => x.personId === best)!.why).toMatch(
      /In touch \d+ days of the last 90/,
    );

    const before = applyCircleMoves(
      db,
      s.moves.map((x) => ({ personId: x.personId, circleId: x.toId })),
    );
    expect(db.select().from(people).where(eq(people.id, best)).get()!.circleId).toBe(tiers[0]!.id);
    expect(suggestCircles(db, NOW, { inner: 1, close: 5 }).moves).toEqual([]);
    restoreCircles(db, before);
    expect(db.select().from(people).where(eq(people.id, best)).get()!.circleId).toBe(tiers[2]!.id);
  });

  it('names a few people per circle and moves the rest together', () => {
    const ids = Array.from({ length: 6 }, (_, i) => person(`P${i}`));
    ids.forEach((id, i) => {
      for (let n = 0; n <= i; n++)
        m.logTouch(db, { personIds: [id], kind: 'call', occurredAt: new Date(at(-120 - n * 3)) });
    });
    // Two of them are closer already, so for them this is a step out.
    const inner = db.select().from(circles).orderBy(circles.sort).all()[0]!.id;
    for (const id of ids.slice(0, 2))
      db.update(people).set({ circleId: inner }).where(eq(people.id, id)).run();
    const others = ids.slice(2);
    for (const id of others)
      db.update(people).set({ circleId: null }).where(eq(people.id, id)).run();

    const { moves } = suggestCircles(db, NOW);
    const [group, ...more] = groupMoves(moves, 1);
    expect(more).toEqual([]);
    expect(group).toMatchObject({ total: 6, rest: { up: 3, down: 2 } });
    const shown = group!.shown.map((x) => x.personId);
    const rest = (up: boolean) =>
      restMoves(moves, [{ toId: group!.toId, up }], shown).map((x) => x.personId);
    expect(rest(false).sort()).toEqual(ids.slice(0, 2).sort());
    expect([...shown, ...rest(true)].sort()).toEqual([...others].sort());
    expect(restMoves(moves, [{ toId: 'cir_other', up: true }], [])).toEqual([]);
  });

  it('works from touches alone', () => {
    const a = person('A');
    for (let i = 1; i <= 6; i++)
      m.logTouch(db, { personIds: [a], kind: 'call', occurredAt: new Date(at(-i * 3)) });
    const s = suggestCircles(db, NOW);
    expect(s.usedMessages).toBe(false);
    expect(s.moves[0]?.personId).toBe(a);
  });
});
