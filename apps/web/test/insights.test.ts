import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createDb, eq, openSqlite, people, upgradeOpen, type Database } from '@crm/db';
import * as m from '../src/server/model/mutations';
import { getInsights, getPersonStats, getRecap } from '../src/server/model/insights';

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

// Before the real clock, since logTouch refuses future touches.
const NOW = new Date('2026-12-09T12:00:00Z'); // a Wednesday everywhere
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 864e5);

function add(firstName: string, extra: Partial<typeof people.$inferInsert> = {}) {
  const id = m.createPerson(db, { firstName, lastName: null });
  db.update(people)
    .set({ createdAt: daysAgo(400), ...extra })
    .where(eq(people.id, id))
    .run();
  return id;
}
const touch = (ids: string[], ago: number, kind: 'call' | 'meet' | 'text' = 'call') =>
  m.logTouch(db, { personIds: ids, kind, occurredAt: daysAgo(ago) });

describe('insights', () => {
  it('is empty but valid with no data', () => {
    const ins = getInsights(db, NOW);
    expect(ins.totals.touches).toBe(0);
    expect(ins.trend).toHaveLength(26);
    expect(ins.streak.current).toBe(0);
    expect(ins.checkIns.rate).toBeNull();
    expect(ins.circles.map((c) => c.status)).toContain('on-track');
  });

  it('charts the trend, circle health, drift, connectors and introducers', () => {
    const ines = add('Ines', { circleId: 'cir_inner' }); // 14 days
    const ivo = add('Ivo', { circleId: 'cir_inner' });
    const cole = add('Cole', { circleId: 'cir_close' }); // 30 days
    const dana = add('Dana', { introducedById: cole });
    const eli = add('Eli', { introducedById: cole });
    add('Gone', { circleId: 'cir_inner', archivedAt: daysAgo(1) });

    // Ines every week for 5 weeks (current week included).
    for (const d of [0, 7, 14, 21, 28]) touch([ines], d);
    // Ivo hasn't been seen for 40 days: overdue in Inner.
    touch([ivo], 40);
    // Cole monthly, then nothing for 100 days: drifting.
    for (const d of [190, 160, 130, 100]) touch([cole], d);
    // A dinner with Dana, Eli and Cole.
    touch([dana, eli, cole], 100, 'meet');
    touch([dana], 12, 'text');
    m.addRelationship(db, dana, { kind: 'partner', relatedPersonId: eli });

    const ins = getInsights(db, NOW);
    expect(ins.trend.at(-1)!.count).toBe(1);
    expect(ins.trend.at(-2)!.count).toBe(1);
    expect(ins.trend.at(-2)!.people).toBe(1);
    expect(ins.streak.current).toBe(5);

    const inner = ins.circles.find((c) => c.circle.id === 'cir_inner')!;
    expect(inner.members).toBe(2); // the archived one doesn't count
    expect(inner.due).toBe(1);
    expect(inner.status).toBe('overdue');
    expect(inner.mostOverdue[0]!.id).toBe(ivo);
    expect(ins.circles.find((c) => c.circle.id === 'cir_close')!.status).toBe('overdue');

    expect(ins.drifting.map((p) => p.id)).toEqual([cole]);

    // Ines: 4 on-time weekly check-ins in the last 90 days.
    expect(ins.checkIns.onTime).toBe(4);
    expect(ins.checkIns.total).toBe(4);
    expect(ins.checkIns.streak).toBe(4);

    // Cole links Dana and Eli (dinner + introductions); Dana links Eli and Cole.
    const cc = ins.connectors.find((c) => c.id === cole)!;
    expect(cc.connections).toBe(2);
    expect(ins.connectors.find((c) => c.id === dana)!.connections).toBe(2);
    expect(ins.introducers).toEqual([{ id: cole, name: 'Cole', introduced: 2, stillInTouch: 1 }]);
  });
});

describe('recap', () => {
  it('sums up a year', () => {
    const a = add('Ana', { metOn: '2026-03' });
    const b = add('Ben');
    m.logTouch(db, { personIds: [b], kind: 'call', occurredAt: new Date('2024-06-01T12:00') });
    m.logTouch(db, { personIds: [a, b], kind: 'meet', occurredAt: new Date('2026-03-10T12:00') });
    m.logTouch(db, { personIds: [a], kind: 'call', occurredAt: new Date('2026-03-20T12:00') });
    m.logTouch(db, { personIds: [a], kind: 'text', occurredAt: new Date('2026-07-01T12:00') });
    m.createNote(db, { body: 'hi', personId: a });

    const r = getRecap(db, 2026, NOW);
    expect(r.touches).toBe(3);
    expect(r.peopleReached).toBe(2);
    expect(r.busiestMonth).toBe(2);
    expect(r.top[0]).toMatchObject({ id: a, count: 3 });
    expect(r.metThisYear.map((p) => p.id)).toEqual([a]);
    expect(r.reconnected.map((p) => p.id)).toEqual([b]);
    expect(r.notes).toBe(1);
    expect(r.partial).toBe(true);
    expect(r.years[0]).toBe(2026);
    expect(r.years).toContain(2024);
    expect(getRecap(db, 2024, NOW).touches).toBe(1);
  });
});

describe('person stats', () => {
  it('compares the usual gap to the cadence', () => {
    const p = add('Pia', { circleId: 'cir_close' });
    for (const d of [0, 20, 40, 100]) touch([p], d);
    const s = getPersonStats(db, p, 30, NOW);
    expect(s.total).toBe(4);
    expect(s.lastYear).toBe(4);
    expect(s.weeks).toHaveLength(52);
    expect(s.weeks.reduce((n, w) => n + w.count, 0)).toBe(4);
    expect(s.medianGap).toBe(20);
    expect(s.avgGap).toBeCloseTo(100 / 3);
    expect(s.onTime).toEqual({ onTime: 2, total: 3 });
    expect(s.topKind).toBe('call');
  });
});
