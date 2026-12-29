/**
 * Pure maths behind the Insights page and the per-person stats: weeks,
 * gaps, streaks and drift. No database here; the server gathers touch
 * times and hands them in, so all of it is testable with plain numbers.
 */

import { currentRegion } from './region.js';

const DAY = 864e5;

/** 00:00 (server local time) on the first day of the week `t` falls in; the region says which. */
export function weekStart(t: Date | number): Date {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  const dow = (d.getDay() - currentRegion().weekStart + 7) % 7;
  d.setDate(d.getDate() - dow);
  return d;
}

/**
 * A number per week (server local time), cheap enough to call on every
 * touch: days since 1970 in local time, shifted so weeks start on the
 * region's first day (1970-01-01 was a Thursday).
 */
export function weekIndex(t: Date | number): number {
  const ms = typeof t === 'number' ? t : t.getTime();
  const local = ms - new Date(ms).getTimezoneOffset() * 60_000;
  const shift = (4 - currentRegion().weekStart + 7) % 7;
  return Math.floor((Math.floor(local / DAY) + shift) / 7);
}

/** Adds whole weeks by calendar, so a DST change doesn't shift the day. */
function addWeeks(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n * 7);
  return x;
}

/** A stable key for a week: its first day as `YYYY-MM-DD`. */
export function weekKey(t: Date | number): string {
  const d = weekStart(t);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export interface WeekCount {
  /** First day of the week. */
  start: Date;
  count: number;
}

/**
 * How many touches fell in each of the last `weeks` weeks, oldest first,
 * the current (partial) week last.
 */
export function weeklyCounts(times: Iterable<number>, now: Date, weeks: number): WeekCount[] {
  const thisWeek = weekStart(now);
  const out: WeekCount[] = [];
  for (let i = weeks - 1; i >= 0; i--) out.push({ start: addWeeks(thisWeek, -i), count: 0 });
  const last = weekIndex(now);
  for (const t of times) {
    if (t > now.getTime()) continue;
    const i = weeks - 1 - (last - weekIndex(t));
    if (i >= 0) out[i]!.count++;
  }
  return out;
}

export interface Streak {
  /** Weeks in a row up to now (this week counts once it has a touch; an
   *  empty current week doesn't break a streak that ran through last week). */
  current: number;
  longest: number;
  /** True when the streak is alive only because this week isn't over yet. */
  atRisk: boolean;
}

/** Weeks in a row with at least one touch. */
export function weekStreak(times: Iterable<number>, now: Date): Streak {
  const weeks = new Set<number>();
  for (const t of times) if (t <= now.getTime()) weeks.add(weekIndex(t));
  if (!weeks.size) return { current: 0, longest: 0, atRisk: false };

  const thisWeek = weekIndex(now);
  const hasThisWeek = weeks.has(thisWeek);
  let current = 0;
  for (let w = hasThisWeek ? thisWeek : thisWeek - 1; weeks.has(w); w--) current++;

  let longest = 0;
  for (const w of weeks) {
    if (weeks.has(w - 1)) continue; // only count from the start of each run
    let run = 1;
    while (weeks.has(w + run)) run++;
    if (run > longest) longest = run;
  }
  return { current, longest, atRisk: !hasThisWeek && current > 0 };
}

/** Days between consecutive touches (times sorted or not). */
export function gapsInDays(times: number[]): number[] {
  const s = [...times].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 1; i < s.length; i++) out.push((s[i]! - s[i - 1]!) / DAY);
  return out;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function mean(xs: number[]): number | null {
  if (!xs.length) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export interface OnTime {
  /** Check-ins that came within the cadence of the one before. */
  onTime: number;
  /** All check-ins that had one before them to measure from. */
  total: number;
  /** On-time check-ins in a row, most recent first. */
  streak: number;
  /** Each scored check-in, oldest first, for merging across people. */
  marks: { at: number; ok: boolean }[];
}

/**
 * Were check-ins on time? Each touch after the first is on time when it came
 * no more than `cadenceDays` after the previous one. Only touches at or
 * after `since` are scored (the one before still sets the clock).
 */
export function onTimeCheckIns(times: number[], cadenceDays: number, since = -Infinity): OnTime {
  const s = [...times].sort((a, b) => a - b);
  let onTime = 0;
  let total = 0;
  const marks: { at: number; ok: boolean }[] = [];
  for (let i = 1; i < s.length; i++) {
    if (s[i]! < since) continue;
    // Same-day duplicates (a call then a text) aren't separate check-ins.
    const gap = (s[i]! - s[i - 1]!) / DAY;
    if (gap < 0.5) continue;
    const ok = gap <= cadenceDays + 0.5;
    total++;
    if (ok) onTime++;
    marks.push({ at: s[i]!, ok });
  }
  return { onTime, total, streak: trailingOk(marks), marks };
}

/** How many `ok` marks in a row end the list. */
export function trailingOk(marks: { ok: boolean }[]): number {
  let streak = 0;
  for (let i = marks.length - 1; i >= 0 && marks[i]!.ok; i--) streak++;
  return streak;
}

export interface Drift {
  /** Days since the last touch. */
  daysSince: number;
  /** Their usual gap: median of past gaps. */
  usualGap: number;
  /** daysSince / usualGap. 2 means twice as long as usual. */
  ratio: number;
}

/**
 * Is a relationship drifting? Needs a real rhythm to compare against (at
 * least 3 touches), then flags anyone it's been at least twice their usual
 * gap and three weeks since you were last in touch.
 */
export function driftOf(times: number[], now: Date): Drift | null {
  if (times.length < 3) return null;
  const last = Math.max(...times);
  const daysSince = (now.getTime() - last) / DAY;
  const usual = median(gapsInDays(times));
  if (usual === null) return null;
  const usualGap = Math.max(usual, 7); // weekly-or-closer friends aren't "drifting" after 15 days
  const ratio = daysSince / usualGap;
  if (ratio < 2 || daysSince < 21) return null;
  return { daysSince: Math.floor(daysSince), usualGap: Math.round(usual), ratio };
}

/** Months as 0..11 counts, for "busiest month". */
export function monthlyCounts(times: Iterable<number>, year: number): number[] {
  const out = Array.from({ length: 12 }, () => 0);
  for (const t of times) {
    const d = new Date(t);
    if (d.getFullYear() === year) out[d.getMonth()]!++;
  }
  return out;
}

/** "every 9 days", "every 3 weeks", "every 4 months". */
export function formatEvery(days: number): string {
  const d = Math.max(1, Math.round(days));
  if (d === 1) return 'every day';
  if (d < 14) return `every ${d} days`;
  if (d < 60) return `every ${Math.round(d / 7)} weeks`;
  if (d < 700) return `every ${Math.round(d / 30)} months`;
  return `every ${Math.round(d / 365)} years`;
}
