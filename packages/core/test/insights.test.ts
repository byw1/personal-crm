import { describe, expect, it } from 'vitest';
import {
  driftOf,
  formatEvery,
  gapsInDays,
  median,
  monthlyCounts,
  onTimeCheckIns,
  weekIndex,
  weekKey,
  weekStart,
  weekStreak,
  weeklyCounts,
} from '../src/insights';

// A Tuesday afternoon.
const NOW = new Date('2026-12-15T15:00:00');
const daysAgo = (n: number) => NOW.getTime() - n * 864e5;

describe('weeks', () => {
  it('start on Monday at midnight', () => {
    const w = weekStart(NOW);
    expect(w.getDay()).toBe(1);
    expect(w.getHours()).toBe(0);
    expect(weekKey(NOW)).toBe('2026-12-14');
    expect(weekKey(new Date('2026-12-20T23:59:00'))).toBe('2026-12-14'); // Sunday
    expect(weekKey(new Date('2026-12-21T00:00:00'))).toBe('2026-12-21');
    expect(weekIndex(NOW)).toBe(weekIndex(weekStart(NOW)));
    expect(weekIndex(new Date('2026-12-20T23:59:00'))).toBe(weekIndex(NOW));
    expect(weekIndex(new Date('2026-12-21T00:00:00'))).toBe(weekIndex(NOW) + 1);
  });

  it('counts touches per week, current week last', () => {
    const w = weeklyCounts([daysAgo(0), daysAgo(1), daysAgo(8), daysAgo(400)], NOW, 4);
    expect(w).toHaveLength(4);
    expect(w.map((x) => x.count)).toEqual([0, 0, 1, 2]);
    expect(weekKey(w[3]!.start)).toBe('2026-12-14');
  });
});

describe('streaks', () => {
  it('counts weeks in a row and keeps last week’s streak alive', () => {
    const times = [daysAgo(8), daysAgo(15), daysAgo(22), daysAgo(50), daysAgo(57)];
    const s = weekStreak(times, NOW);
    expect(s.current).toBe(3);
    expect(s.atRisk).toBe(true);
    expect(s.longest).toBe(3);
    const s2 = weekStreak([...times, daysAgo(0)], NOW);
    expect(s2).toEqual({ current: 4, longest: 4, atRisk: false });
  });

  it('is zero with a gap last week', () => {
    expect(weekStreak([daysAgo(20)], NOW).current).toBe(0);
    expect(weekStreak([], NOW)).toEqual({ current: 0, longest: 0, atRisk: false });
  });
});

describe('gaps and check-ins', () => {
  it('measures gaps and medians', () => {
    expect(gapsInDays([daysAgo(0), daysAgo(20), daysAgo(10)])).toEqual([10, 10]);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('scores each check-in against the cadence', () => {
    // gaps: 10 (ok), 40 (late), 12 (ok), 13 (ok), and a same-day repeat ignored
    const times = [
      daysAgo(75),
      daysAgo(65),
      daysAgo(25),
      daysAgo(13),
      daysAgo(0),
      daysAgo(0) + 3600e3,
    ];
    const r = onTimeCheckIns(times, 14);
    expect(r.total).toBe(4);
    expect(r.onTime).toBe(3);
    expect(r.streak).toBe(2);
    expect(onTimeCheckIns(times, 14, daysAgo(30)).total).toBe(3);
  });
});

describe('drift', () => {
  it('flags twice the usual gap, with a real rhythm', () => {
    const monthly = [daysAgo(130), daysAgo(100), daysAgo(70)];
    const d = driftOf(monthly, NOW)!;
    expect(d.usualGap).toBe(30);
    expect(d.daysSince).toBe(70);
    expect(d.ratio).toBeCloseTo(70 / 30);
    expect(driftOf([daysAgo(90), daysAgo(60), daysAgo(30)], NOW)).toBeNull();
    expect(driftOf([daysAgo(100), daysAgo(70)], NOW)).toBeNull(); // too few
    // Weekly friends get a week's floor, so 15 days isn't drift.
    expect(driftOf([daysAgo(17), daysAgo(16), daysAgo(15)], NOW)).toBeNull();
  });
});

describe('formatting', () => {
  it('reads cadences', () => {
    expect(formatEvery(1)).toBe('every day');
    expect(formatEvery(9)).toBe('every 9 days');
    expect(formatEvery(30)).toBe('every 4 weeks');
    expect(formatEvery(90)).toBe('every 3 months');
    expect(monthlyCounts([new Date('2026-03-04').getTime()], 2026)[2]).toBe(1);
  });
});
