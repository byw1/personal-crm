import { describe, expect, it } from 'vitest';
import {
  addDays,
  findLoops,
  fitCadence,
  isOverloaded,
  meaningTerms,
  parseAct,
  parseCadenceWords,
  parseWhenWords,
  planLoad,
  snapCadence,
  termsToFts,
  tidyEmail,
  tidyText,
  type ActVocabulary,
} from '../src/shared';
import { tidyPhone } from '../src/phone';

const TODAY = '2026-12-16'; // a Wednesday

describe('open loops', () => {
  it('finds promises with a verb, and when they were promised for', () => {
    const loops = findLoops(
      'Great lunch. I’ll send her the deck by Friday. She is moving to Austin.',
      TODAY,
      'Sarah',
    );
    expect(loops).toEqual([
      {
        title: 'Send Sarah the deck',
        dueOn: '2026-12-18',
        quote: 'I’ll send her the deck by Friday.',
      },
    ]);
  });

  it('handles promised to, need to and remind me to', () => {
    expect(findLoops('Promised to intro him to Dana next week', TODAY).map((l) => l.title)).toEqual(
      ['Intro him to Dana'],
    );
    expect(findLoops('Need to follow up about the lease', TODAY)[0]?.title).toBe(
      'Follow up about the lease',
    );
    expect(findLoops('remind me to book the cabin', TODAY)[0]?.title).toBe('Book the cabin');
  });

  it('skips vague or finished ones', () => {
    expect(findLoops('I’ll see how it goes. I should relax more.', TODAY)).toEqual([]);
    expect(findLoops('I already sent her the deck, I’ll send more later', TODAY)).toEqual([]);
    expect(findLoops('She will send me the deck.', TODAY)).toEqual([]);
  });

  it('reads mentions as names', () => {
    expect(findLoops('I will introduce @[Tom Lee](per_1) to Ana', TODAY)[0]?.title).toBe(
      'Introduce Tom Lee to Ana',
    );
  });
});

describe('even out the load', () => {
  it('keeps the first few today and pushes the rest to later days', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, dueOn: '2026-12-01' }));
    const plan = planLoad(items, TODAY, 3);
    expect(plan.moves.map((m) => [m.id, m.to])).toEqual([
      ['p3', '2026-12-17'],
      ['p4', '2026-12-17'],
      ['p5', '2026-12-17'],
      ['p6', '2026-12-18'],
    ]);
    expect(plan.lastDay).toBe('2026-12-18');
  });

  it('counts people already due on later days, and never moves anyone earlier', () => {
    const plan = planLoad(
      [
        { id: 'a', dueOn: TODAY },
        { id: 'b', dueOn: TODAY },
        { id: 'c', dueOn: '2026-12-17' },
        { id: 'd', dueOn: '2026-12-17' },
      ],
      TODAY,
      1,
    );
    expect(plan.moves).toEqual([
      { id: 'b', from: TODAY, to: '2026-12-17' },
      { id: 'c', from: '2026-12-17', to: '2026-12-18' },
      { id: 'd', from: '2026-12-17', to: '2026-12-19' },
    ]);
  });

  it('fills each day from the first with room, however many people there are', () => {
    // The obvious (slow) way, to compare with: walk from each due day.
    const days = Array.from({ length: 200 }, (_, i) => addDays(TODAY, i));
    const items = Array.from({ length: 400 }, (_, i) => ({
      id: `p${i}`,
      dueOn: days[(i * 7) % 12 === 5 ? 0 : (i * i) % 14]!,
    }));
    const taken = new Map<string, number>();
    const expected = items
      .map((it, i) => ({ ...it, i }))
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.i - b.i)
      .flatMap((it) => {
        const to = days.slice(days.indexOf(it.dueOn)).find((d) => (taken.get(d) ?? 0) < 4)!;
        taken.set(to, (taken.get(to) ?? 0) + 1);
        return to === it.dueOn ? [] : [{ id: it.id, from: it.dueOn, to }];
      });
    expect(planLoad(items, TODAY, 4).moves).toEqual(expected);
  });

  it('only offers when today is well over', () => {
    expect(isOverloaded(4, 3)).toBe(false);
    expect(isOverloaded(6, 3)).toBe(true);
  });
});

describe('adaptive cadences', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  const every = (days: number, n: number) =>
    Array.from({ length: n }, (_, i) => now.getTime() - (i * days + 1) * 864e5);

  it('suggests a looser cadence for someone you talk to every couple of months', () => {
    expect(fitCadence(every(60, 6), 14, now)).toMatchObject({ days: 60, direction: 'looser' });
  });
  it('suggests a tighter one for a weekly friend in a monthly circle', () => {
    expect(fitCadence(every(7, 8), 30, now)).toMatchObject({ days: 7, direction: 'tighter' });
  });
  it('says nothing when it already fits, or with little history', () => {
    expect(fitCadence(every(30, 6), 30, now)).toBeNull();
    expect(fitCadence(every(30, 3), 7, now)).toBeNull();
  });
  it('suggests one for someone with no cadence', () => {
    expect(fitCadence(every(21, 5), null, now)).toMatchObject({ days: 21, direction: 'new' });
  });
  it('snaps to familiar steps', () => {
    expect(snapCadence(50)).toBe(45);
    expect(snapCadence(100)).toBe(90);
  });
});

describe('⌘K commands', () => {
  const v: ActVocabulary = {
    circles: ['Inner circle', 'Close', 'Network', 'Acquaintances'],
    companies: ['Stripe', 'Blue Bottle Coffee'],
    cities: ['Austin', 'New York'],
    tags: ['investor', 'fintech'],
    lists: ['Old coworkers'],
  };
  it('snoozes a circle until a month', () => {
    expect(parseAct('snooze all Network till January', TODAY, v)).toEqual({
      verb: 'snooze',
      target: { circle: 'Network' },
      until: '2027-01-01',
    });
  });
  it('tags people at a company', () => {
    expect(parseAct('tag everyone at Stripe fintech', TODAY, v)).toEqual({
      verb: 'tag',
      target: { company: 'Stripe' },
      tag: 'fintech',
    });
    expect(parseAct('tag everyone at Blue Bottle Coffee as coffee people', TODAY, v)).toMatchObject(
      {
        target: { company: 'Blue Bottle Coffee' },
        tag: 'coffee people',
      },
    );
  });
  it('moves people in a city to a circle, and sets cadences', () => {
    expect(parseAct('move everyone in Austin to Close', TODAY, v)).toEqual({
      verb: 'circle',
      target: { city: 'Austin' },
      circle: 'Close',
    });
    expect(parseAct('set cadence for Inner circle to 2 weeks', TODAY, v)).toEqual({
      verb: 'cadence',
      target: { circle: 'Inner circle' },
      cadenceDays: 14,
    });
  });
  it('stars, untags and wakes', () => {
    expect(parseAct('star everyone tagged investor', TODAY, v)).toEqual({
      verb: 'star',
      target: { tag: 'investor' },
    });
    expect(parseAct('untag fintech from Network', TODAY, v)).toEqual({
      verb: 'untag',
      target: { circle: 'Network' },
      tag: 'fintech',
    });
    expect(parseAct('wake up everyone in Old coworkers', TODAY, v)).toEqual({
      verb: 'unsnooze',
      target: { list: 'Old coworkers' },
    });
  });
  it('is not a command without a target or with leftovers', () => {
    expect(parseAct('snooze', TODAY, v)).toBeNull();
    expect(parseAct('Sarah Chen', TODAY, v)).toBeNull();
    expect(parseAct('archive Network friends of mine', TODAY, v)).toBeNull();
    expect(parseAct('move Network to Mars', TODAY, v)).toBeNull();
  });
  it('reads when and how often', () => {
    expect(parseWhenWords('next week', TODAY)).toBe('2026-12-21');
    expect(parseWhenWords('2 weeks', TODAY)).toBe('2026-12-30');
    expect(parseWhenWords('jan 15', TODAY)).toBe('2027-01-15');
    expect(parseWhenWords('march', TODAY)).toBe('2027-03-01');
    expect(parseWhenWords('end of month', TODAY)).toBe('2026-12-31');
    expect(parseWhenWords('soon-ish', TODAY)).toBeNull();
    expect(parseCadenceWords('monthly')).toBe(30);
    expect(parseCadenceWords('3 weeks')).toBe(21);
    expect(parseCadenceWords('never')).toBe(0);
  });
});

describe('tidy', () => {
  it('formats North American phones and leaves others mostly alone', () => {
    expect(tidyPhone('4155550123')).toBe('(415) 555-0123');
    expect(tidyPhone('+1 415.555.0123')).toBe('(415) 555-0123');
    expect(tidyPhone('(415) 555-0123')).toBeNull();
    expect(tidyPhone('+44  20 7946  0958')).toBe('+44 20 7946 0958');
    expect(tidyPhone('415-555-0123 ext 4')).toBeNull();
    expect(tidyPhone('12345')).toBeNull();
  });
  it('trims text and lowercases emails', () => {
    expect(tidyText('  Sarah  ')).toBe('Sarah');
    expect(tidyText('Sarah')).toBeNull();
    expect(tidyEmail(' Sarah@Example.COM ')).toBe('sarah@example.com');
    expect(tidyEmail('sarah@example.com')).toBeNull();
  });
});

describe('search by meaning (offline terms)', () => {
  it('widens a question into related words', () => {
    const t = meaningTerms('Who was thinking about leaving their job?');
    expect(t).toContain('leav');
    expect(t).toContain('quit');
    expect(t).toContain('laid off');
    expect(t).not.toContain('who');
    expect(termsToFts(['quit', 'laid off'])).toBe('"quit"* OR "laid off"*');
  });
});
