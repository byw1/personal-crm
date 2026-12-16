import { describe, expect, it } from 'vitest';
import {
  detectTrips,
  distanceKm,
  formatDayRange,
  giftIdeas,
  introAskText,
  inviteText,
  layoutGraph,
  lookupCity,
  milestone,
  normalizePlace,
  pairKey,
  pickGathering,
  tieStrength,
  tripText,
  type GatherCandidate,
  type PairLink,
} from '../src/shared.js';

const NOW = new Date('2026-12-09T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 864e5);

describe('places', () => {
  it('normalizes and looks up cities, with aliases and country checks', () => {
    expect(normalizePlace(' São Paulo ')).toBe('sao paulo');
    expect(lookupCity('SF')?.name).toBe('San Francisco');
    expect(lookupCity('new york city')?.name).toBe('New York');
    expect(lookupCity('Portland', 'US')?.name).toBe('Portland');
    expect(lookupCity('Portland', 'GB')).toBeNull();
    expect(lookupCity('Nowhereville')).toBeNull();
  });

  it('measures distance', () => {
    const sf = lookupCity('San Francisco')!;
    const oak = lookupCity('Oakland')!;
    const la = lookupCity('Los Angeles')!;
    expect(distanceKm(sf, oak)).toBeLessThan(20);
    expect(distanceKm(sf, la)).toBeGreaterThan(500);
  });
});

describe('tie strength', () => {
  it('ranks close, recent, frequent ties above faint ones', () => {
    const close = tieStrength(
      { cadenceDays: 14, lastTouchAt: daysAgo(5), touchesLastYear: 20 },
      NOW,
    );
    const faint = tieStrength({ cadenceDays: null, lastTouchAt: null, touchesLastYear: 0 }, NOW);
    const mid = tieStrength(
      { cadenceDays: 90, lastTouchAt: daysAgo(120), touchesLastYear: 3 },
      NOW,
    );
    expect(close).toBeGreaterThan(0.9);
    expect(faint).toBeLessThan(0.2);
    expect(mid).toBeGreaterThan(faint);
    expect(mid).toBeLessThan(close);
  });
});

describe('graph layout', () => {
  it('is deterministic, inside the box, and pins the focus at the centre', () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `per_${i}`, pinned: i === 0 }));
    const edges = nodes.slice(1).map((n) => ({ a: 'per_0', b: n.id }));
    const a = layoutGraph(nodes, edges, { width: 400, height: 300, pad: 20 });
    const b = layoutGraph(nodes, edges, { width: 400, height: 300, pad: 20 });
    expect([...a.entries()]).toEqual([...b.entries()]);
    expect(a.get('per_0')).toEqual({ x: 200, y: 150 });
    for (const p of a.values()) {
      expect(p.x).toBeGreaterThanOrEqual(20);
      expect(p.x).toBeLessThanOrEqual(380);
      expect(p.y).toBeGreaterThanOrEqual(20);
      expect(p.y).toBeLessThanOrEqual(280);
    }
    // Spread out, not piled on one spot.
    const xs = [...a.values()].map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(100);
  });

  it('handles zero and one node', () => {
    expect(layoutGraph([], []).size).toBe(0);
    expect(layoutGraph([{ id: 'x' }], [], { width: 100, height: 100 }).get('x')).toEqual({
      x: 50,
      y: 50,
    });
  });
});

describe('trips', () => {
  const cities = [
    { key: 'austin', name: 'Austin' },
    { key: 'new york', name: 'New York', aliases: ['nyc'] },
    { key: 'york', name: 'York' },
    { key: 'san francisco', name: 'San Francisco' },
  ];
  it('finds trips by location or title, merges nearby days, skips home and the past', () => {
    const trips = detectTrips(
      [
        {
          id: '1',
          title: 'Flight to Austin',
          start: '2026-12-20T16:00:00Z',
          end: '2026-12-20T20:00:00Z',
        },
        {
          id: '2',
          title: 'Hotel',
          location: 'Hyatt, Austin, TX',
          start: '2026-12-21T00:00:00Z',
          end: '2026-12-23T16:00:00Z',
        },
        {
          id: '3',
          title: 'Dinner',
          location: 'Nopa, San Francisco',
          start: '2026-12-18T02:00:00Z',
          end: '2026-12-18T04:00:00Z',
        },
        {
          id: '4',
          title: 'NYC offsite',
          start: '2027-01-10T00:00:00Z',
          end: '2027-01-12T00:00:00Z',
          allDay: true,
        },
        {
          id: '5',
          title: 'Trip to Austin',
          start: '2026-11-01T16:00:00Z',
          end: '2026-11-02T16:00:00Z',
        },
        {
          id: '6',
          title: 'Zoom',
          location: 'https://zoom.us/j/1',
          start: '2026-12-19T16:00:00Z',
          end: '2026-12-19T17:00:00Z',
        },
      ],
      cities,
      { home: 'San Francisco', today: '2026-12-16', timeZone: 'America/Los_Angeles' },
    );
    expect(trips.map((t) => [t.city, t.startOn, t.endOn])).toEqual([
      ['Austin', '2026-12-20', '2026-12-23'],
      ['New York', '2027-01-09', '2027-01-11'],
    ]);
    expect(trips[0]!.titles).toEqual(['Flight to Austin', 'Hotel']);
  });

  it('formats day ranges', () => {
    expect(formatDayRange('2027-01-05')).toBe('Jan 5');
    expect(formatDayRange('2027-01-05', '2027-01-08')).toBe('Jan 5–8');
    expect(formatDayRange('2027-01-30', '2027-02-02')).toBe('Jan 30 – Feb 2');
  });
});

describe('drafts', () => {
  it('writes the intro ask, trip text and invite', () => {
    expect(
      introAskText({
        bridgeFirst: 'Sam',
        targetName: 'Ana Ruiz',
        targetFirst: 'Ana',
        about: 'Stripe',
        link: 'are friends',
      }),
    ).toContain('connect with Ana Ruiz at Stripe (I think you are friends)');
    expect(
      tripText({ first: 'Tom', city: 'Austin', startOn: '2027-01-05', endOn: '2027-01-08' }),
    ).toBe(
      "Hey Tom! I'll be in Austin Jan 5–8. Any chance you're free for a coffee or a drink while I'm there? Would love to catch up.",
    );
    const inv = inviteText({
      kind: 'dinner',
      firstNames: ['Ana', 'Ben', 'Cal'],
      when: 'Friday',
      where: 'my place',
    });
    expect(inv).toMatch(/^Hey Ana, Ben and Cal!/);
    expect(inv).toContain('a small dinner Friday at my place');
    expect(inviteText({ kind: 'game night', firstNames: [] })).toContain('Hey all!');
  });
});

describe('gift ideas', () => {
  it('pulls topics from notes with the line they came from, newest first', () => {
    const ideas = giftIdeas([
      { text: 'Training for the Chicago marathon in October.', kind: 'note', at: daysAgo(10) },
      {
        text: 'She is really into natural wine lately. Also allergic to nuts!',
        kind: 'note',
        at: daysAgo(3),
      },
      {
        text: 'Loves the band Big Thief and has been wanting a record player.',
        kind: 'touch',
        at: daysAgo(30),
      },
      { text: 'Works at Stripe on payments.', kind: 'summary', at: daysAgo(100) },
    ]);
    const topics = ideas.map((i) => i.topic);
    expect(topics.slice(0, 2)).toEqual(['Wine', 'Running']);
    expect(topics).toContain('Music');
    const caution = ideas.find((i) => i.caution);
    expect(caution?.topic).toBe('Allergies and diet');
    expect(caution?.quote).toBe('Also allergic to nuts!');
    expect(ideas.find((i) => i.topic === 'Running')?.quote).toBe(
      'Training for the Chicago marathon in October.',
    );
  });

  it('uses mention names, keeps a loose "likes" line, and finds nothing in plain facts', () => {
    const ideas = giftIdeas([
      {
        text: 'Dinner with @[Sam Lee](per_abc). He is obsessed with Lego Technic sets.',
        kind: 'note',
      },
    ]);
    expect(ideas).toHaveLength(1);
    expect(ideas[0]!.topic).toBe('From your notes');
    expect(ideas[0]!.quote).toBe('He is obsessed with Lego Technic sets.');
    expect(
      giftIdeas([{ text: 'Works at Stripe. Of course he runs the team.', kind: 'note' }]),
    ).toEqual([]);
  });

  it('marks milestones', () => {
    expect(milestone('birthday', 40)).toBe('Turning 40, a big one');
    expect(milestone('birthday', 37)).toBeNull();
    expect(milestone('anniversary', 10)).toBe('10 years, a milestone');
    expect(milestone('birthday', null)).toBeNull();
  });
});

describe('gatherings', () => {
  const c = (id: string, over: Partial<GatherCandidate> = {}): GatherCandidate => ({
    id,
    name: id.toUpperCase(),
    firstName: id,
    overdue: 0,
    overdueDays: null,
    tie: 0.5,
    tags: [],
    companies: [],
    circleId: null,
    ...over,
  });
  it('starts from the most overdue and adds people who fit, with reasons', () => {
    const cands = [
      c('ana', { overdue: 1.2, overdueDays: 40 }),
      c('ben', { overdue: 0.4, overdueDays: 5 }),
      c('cal', { overdue: 0.4, overdueDays: 5, tags: ['climbing'] }),
      c('dee', { tags: ['climbing'] }),
      c('eve'),
    ];
    const links = new Map<string, PairLink>([
      [pairKey('ana', 'ben'), { strength: 1, label: 'friends' }],
    ]);
    const picks = pickGathering(cands, links, { size: 3 });
    expect(picks.map((p) => p.id)).toEqual(['ana', 'ben', 'cal']);
    expect(picks[0]!.reasons).toEqual(['overdue by 6 weeks', 'knows ben (friends)']);
    expect(picks[1]!.reasons[1]).toBe('knows ana (friends)');
  });

  it('skips, keeps, shuffles and stops when people run out', () => {
    const cands = [c('ana', { overdue: 1 }), c('ben', { overdue: 0.9 }), c('cal')];
    expect(pickGathering(cands, new Map(), { size: 6 }).length).toBe(3);
    expect(
      pickGathering(cands, new Map(), { size: 2, skip: new Set(['ana']) }).map((p) => p.id),
    ).toEqual(['ben', 'cal']);
    expect(pickGathering(cands, new Map(), { size: 2, keep: ['cal'] })[0]!.id).toBe('cal');
    expect(pickGathering(cands, new Map(), { size: 2, seed: 1 })[0]!.id).toBe('ben');
    expect(pickGathering([], new Map(), { size: 4 })).toEqual([]);
  });
});
