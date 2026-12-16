import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createDb, eq, getSetting, openSqlite, people, upgradeOpen, type Database } from '@crm/db';
import * as m from '../src/server/model/mutations';
import {
  findIntros,
  graphData,
  loadNetwork,
  occasions,
  placesData,
  planGathering,
  travelData,
  tripsSoon,
  upcomingTrips,
} from '../src/server/model/network';
import {
  addTrip,
  removeTrip,
  setHomeCity,
  syncCalendarTrips,
} from '../src/server/model/network-trips';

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

const NOW = new Date('2026-12-09T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 864e5);

function add(
  firstName: string,
  extra: Partial<typeof people.$inferInsert> & {
    company?: string;
    title?: string;
    phone?: string;
  } = {},
) {
  const { company, title, phone, ...rest } = extra;
  const id = m.createPerson(db, { firstName, lastName: 'Test', company, title, phone });
  db.update(people)
    .set({ createdAt: daysAgo(400), ...rest })
    .where(eq(people.id, id))
    .run();
  return id;
}
const touch = (ids: string[], ago: number) =>
  m.logTouch(db, { personIds: ids, kind: 'meet', occurredAt: daysAgo(ago) });

describe('warm intros', () => {
  it('finds who works there, who you know well, and friends who can introduce you', () => {
    const ana = add('Ana', { company: 'Stripe', title: 'Engineer' }); // a faint tie
    const bo = add('Bo', { company: 'Stripe', circleId: 'cir_inner' });
    const sam = add('Sam', { circleId: 'cir_inner', phone: '+1 415 555 0101' });
    const old = add('Olu');
    m.addPosition(db, old, { company: 'Stripe', endedOn: '2020' });
    add('Nobody');
    const far = add('Fay');
    m.addPosition(db, far, { company: 'Stripe Climate' }); // "stripe" matches the start of a name
    m.addRelationship(db, sam, { kind: 'friend', relatedPersonId: ana });
    for (const d of [3, 20, 40]) touch([sam], d);
    for (const d of [5, 50]) touch([bo], d);

    const res = findIntros(loadNetwork(db, NOW), 'stripe');
    expect(res.total).toBe(4);
    expect(res.matched).toEqual(['Stripe', 'Stripe Climate']);
    expect(res.about).toBe('stripe');
    expect(res.direct.map((t) => t.id)).toEqual([bo]);
    expect(res.paths[0]!.bridge.id).toBe(sam);
    expect(res.paths[0]!.target.id).toBe(ana);
    expect(res.paths[0]!.target.why).toBe('Engineer at Stripe');
    expect(res.paths[0]!.link.label).toBe('friends');
    // Bo is at Stripe and close to you, so Bo can introduce colleagues you barely know.
    expect(res.paths[1]!.bridge.id).toBe(bo);
    expect(res.paths[1]!.target.id).toBe(ana);
    expect(res.paths[1]!.link.label).toBe('both at Stripe');
    expect(res.paths[1]!.alsoKnows.map((a) => a.id)).toEqual([old]);
    expect(res.cold.map((t) => [t.id, t.why])).toEqual([[far, 'at Stripe Climate']]);
  });

  it('matches tags and job titles, and nothing for an empty query', () => {
    const vc = add('Vic', { company: 'Acme Ventures', title: 'Partner, investor relations' });
    const tagged = add('Tia');
    m.addPersonTags(db, [tagged], ['Investor']);
    const res = findIntros(loadNetwork(db, NOW), 'investor');
    expect(new Set([...res.direct, ...res.cold].map((t) => t.id))).toEqual(new Set([vc, tagged]));
    expect(findIntros(loadNetwork(db, NOW), ' ').total).toBe(0);
  });
});

describe('graph', () => {
  it('links people by relationships, touches together, introductions and work', () => {
    const a = add('Ann', { company: 'Figma' });
    const b = add('Ben', { company: 'Figma' });
    const c = add('Cyd', { introducedById: a });
    const d = add('Dov');
    for (const ago of [4, 30, 60]) touch([c, d], ago);
    const base = loadNetwork(db, NOW);
    const all = graphData(base);
    expect(all.connected).toBe(4);
    const edges = new Map(all.edges.map((e) => [[e.a, e.b].sort().join('|'), e.label]));
    expect(edges.get([a, b].sort().join('|'))).toBe('both at Figma');
    expect(edges.get([c, d].sort().join('|'))).toBe('together 3 times');
    expect(edges.get([a, c].sort().join('|'))).toBe('introduced you');

    const around = graphData(base, { focusId: c });
    expect(around.focus?.id).toBe(c);
    expect(around.links.map((l) => l.id)).toEqual([d, a]);
    expect(around.nodes.map((n) => n.id).sort()).toEqual([a, b, c, d].sort()); // b via the second ring

    const workOnly = graphData(base, { kinds: ['work'] });
    expect(workOnly.edges).toHaveLength(1);
  });

  it('ignores big group touches', () => {
    const ids = Array.from({ length: 14 }, (_, i) => add(`P${i}`));
    touch(ids, 2);
    expect(graphData(loadNetwork(db, NOW)).edges).toHaveLength(0);
  });
});

describe('places and travel', () => {
  it('groups cities, places them, and lists who to see on a trip', () => {
    const t1 = add('Tex', { city: 'Austin', circleId: 'cir_close', phone: '512 555 0100' });
    add('Tia', { city: 'austin ' });
    add('Rio', { city: 'Round Rock', latitude: 30.51, longitude: -97.68 }); // ~27 km out
    add('Sue', { city: 'San Francisco' });
    add('Who');
    touch([t1], 60); // overdue in Close (30 days)
    const base = loadNetwork(db, NOW);
    const { places, unplaced, home } = placesData(db, base);
    expect(places.map((p) => [p.name, p.count])).toEqual([
      ['Austin', 2],
      ['Round Rock', 1],
      ['San Francisco', 1],
    ]);
    expect(places[0]!.lat).toBeCloseTo(30.27);
    expect(unplaced).toBe(1);
    expect(home).toBe('Austin');

    const trip = travelData(db, base, 'Austin');
    expect(trip.people.map((p) => p.firstName)).toEqual(['Tex', 'Tia', 'Rio']);
    expect(trip.people[0]!.health).toBe('due');
    expect(trip.people[0]!.phone).toBe('512 555 0100');
    expect(trip.people[2]!.nearKm).toBeGreaterThan(20);
    expect(trip.nearby).toBe(1);
  });

  it('saves, removes and lists trips, and spots them on the calendar', () => {
    add('Tex', { city: 'Austin' });
    add('Sue', { city: 'San Francisco' });
    add('Sal', { city: 'San Francisco' });
    setHomeCity(db, 'San Francisco');
    const id = addTrip(
      db,
      { city: 'Austin', startOn: '2026-12-20', endOn: '2026-12-22' },
      '2026-12-09',
    );
    expect(() =>
      addTrip(db, { city: 'Austin', startOn: '2026-12-20', endOn: '2026-12-19' }, '2026-12-09'),
    ).toThrow(/leave before/);
    expect(() => addTrip(db, { city: '', startOn: '2026-12-20' }, '2026-12-09')).toThrow();

    const r = syncCalendarTrips(
      db,
      [
        {
          id: 'e1',
          title: 'Offsite',
          location: 'Austin, TX',
          start: '2026-12-21T16:00:00Z',
          end: '2026-12-21T20:00:00Z',
        },
        {
          id: 'e2',
          title: 'Lunch',
          location: 'San Francisco',
          start: '2026-12-12T20:00:00Z',
          end: '2026-12-12T21:00:00Z',
        },
        {
          id: 'e3',
          title: 'NYC',
          location: 'New York',
          start: '2026-12-14T20:00:00Z',
          end: '2026-12-14T21:00:00Z',
        },
      ],
      NOW,
    );
    expect(r).toEqual({ seen: 3, trips: 1 });
    const base = loadNetwork(db, NOW);
    let trips = upcomingTrips(db, base, '2026-12-09');
    // The calendar's Austin trip starts a day later than yours, so both show.
    expect(trips.map((t) => [t.city, t.startOn, t.source, t.people])).toEqual([
      ['Austin', '2026-12-20', 'manual', 1],
      ['Austin', '2026-12-21', 'calendar', 1],
    ]);
    expect(tripsSoon(db, '2026-12-09').map((t) => [t.city, t.people])).toEqual([
      ['Austin', 1],
      ['Austin', 1],
    ]);
    const undo = removeTrip(db, id);
    removeTrip(db, trips[1]!.id);
    expect(upcomingTrips(db, base, '2026-12-09')).toEqual([]);
    undo();
    trips = upcomingTrips(db, base, '2026-12-09');
    expect(trips).toHaveLength(1);
    expect(upcomingTrips(db, base, '2027-01-01')).toEqual([]);
    expect(getSetting(db, 'network.home')).toBe('San Francisco');
  });
});

describe('gatherings', () => {
  it('picks a group in a city, leaving out the snoozed', () => {
    const a = add('Ana', { city: 'Oakland', circleId: 'cir_close' });
    const b = add('Ben', { city: 'Oakland', circleId: 'cir_close' });
    const c = add('Cal', { city: 'Oakland' });
    add('Dee', { city: 'Oakland', snoozedUntil: new Date(Date.now() + 30 * 864e5) });
    add('Eve', { city: 'Boston' });
    m.addRelationship(db, a, { kind: 'friend', relatedPersonId: c });
    touch([a], 60);
    touch([b], 45);
    const res = planGathering(db, loadNetwork(db, NOW), { city: 'oakland' }, { size: 6 });
    expect(res.pool).toBe(3);
    expect(res.picks.map((p) => p.id)).toEqual([a, c, b]);
    expect(res.picks[0]!.reasons[0]).toMatch(/^overdue by/);
    expect(res.picks[1]!.reasons).toContain('knows Ana (friends)');
  });
});

describe('occasions', () => {
  it('lists upcoming dates with gift ideas from notes', () => {
    const a = add('Ana');
    m.addImportantDate(db, a, { kind: 'birthday', month: 12, day: 20, year: 1986 });
    m.createNote(db, { personId: a, body: 'Ana is getting really into bouldering.' });
    const b = add('Ben');
    m.addImportantDate(db, b, { kind: 'birthday', month: 3, day: 1 });
    const list = occasions(db, '2026-12-09', 45);
    expect(list).toHaveLength(1);
    expect(list[0]!.age).toBe(40);
    expect(list[0]!.milestone).toBe('Turning 40, a big one');
    expect(list[0]!.ideas[0]!.topic).toBe('Climbing');
    expect(list[0]!.ideas[0]!.quote).toBe('Ana is getting really into bouldering.');
  });
});
