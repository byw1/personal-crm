/**
 * The Sunday plan: spreading the week's check-ins over its days (a few a day
 * rather than everyone on Monday) and picking a group for one dinner. Pure
 * functions; the server gathers who's due (apps/web/src/server/model/plan.ts).
 */
import { addDays, weekday } from './checkin.js';

export interface PlanCandidate {
  personId: string;
  name: string;
  firstName: string;
  /** Lower goes first (most overdue relative to their cadence). */
  urgency: number;
  /** Has to land on this day: a birthday or a reminder that day. */
  fixedDay?: string | null;
  /** Why they're in the plan: "3 weeks overdue", "Birthday Thursday". */
  reason: string;
  /** For grouping a dinner. */
  group?: { key: string; label: string } | null;
}

export interface PlannedItem extends PlanCandidate {
  day: string;
}

/**
 * The days a plan covers. On a Sunday (the day it's made for) that's the
 * coming Monday to Sunday; any other day, today to this Sunday, or to next
 * Sunday when fewer than three days are left.
 */
export function planWindow(today: string): string[] {
  const wd = weekday(today);
  const start = wd === 0 ? addDays(today, 1) : today;
  let len = wd === 0 ? 7 : 8 - wd;
  if (len < 3) len += 7;
  return Array.from({ length: len }, (_, i) => addDays(start, i));
}

/** The Monday a window starts its week on, used to key a saved plan. */
export function planWeekKey(today: string): string {
  const first = planWindow(today)[0]!;
  const wd = weekday(first);
  return addDays(first, -((wd + 6) % 7));
}

/**
 * Put each candidate on a day. Fixed ones go on their day (even past the
 * cap); the rest fill the emptiest days first, most urgent first, at most
 * `perDay` a day. Who doesn't fit is returned as `overflow`.
 */
export function spreadWeek(
  candidates: PlanCandidate[],
  days: string[],
  perDay = 3,
): { items: PlannedItem[]; overflow: PlanCandidate[] } {
  const load = new Map(days.map((d) => [d, 0]));
  const items: PlannedItem[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c.fixedDay || !load.has(c.fixedDay) || seen.has(c.personId)) continue;
    seen.add(c.personId);
    items.push({ ...c, day: c.fixedDay });
    load.set(c.fixedDay, load.get(c.fixedDay)! + 1);
  }
  const overflow: PlanCandidate[] = [];
  const rest = candidates
    .filter((c) => !seen.has(c.personId))
    .sort((a, b) => a.urgency - b.urgency || a.name.localeCompare(b.name));
  for (const c of rest) {
    if (seen.has(c.personId)) continue;
    seen.add(c.personId);
    let best: string | null = null;
    for (const d of days) {
      const n = load.get(d)!;
      if (n >= perDay) continue;
      if (best === null || n < load.get(best)!) best = d;
    }
    if (best === null) {
      overflow.push(c);
      continue;
    }
    items.push({ ...c, day: best });
    load.set(best, load.get(best)! + 1);
  }
  items.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.urgency - b.urgency));
  return { items, overflow };
}

export interface DinnerPick {
  day: string;
  label: string;
  people: { personId: string; name: string; firstName: string }[];
}

/**
 * Three or four overdue people who share a city or circle, for one group
 * dinner on a Thursday, Friday or Saturday of the window. Null when no group
 * of three exists.
 */
export function pickDinner(candidates: PlanCandidate[], days: string[]): DinnerPick | null {
  const groups = new Map<string, { label: string; list: PlanCandidate[] }>();
  for (const c of candidates) {
    if (!c.group) continue;
    const g = groups.get(c.group.key) ?? { label: c.group.label, list: [] };
    if (!g.list.some((x) => x.personId === c.personId)) g.list.push(c);
    groups.set(c.group.key, g);
  }
  let best: { label: string; list: PlanCandidate[] } | null = null;
  for (const g of groups.values()) {
    if (g.list.length < 3) continue;
    if (!best || g.list.length > best.list.length) best = g;
  }
  if (!best) return null;
  const day =
    [4, 6, 5].map((w) => days.find((d) => weekday(d) === w)).find(Boolean) ?? days.at(-1)!;
  const people = [...best.list]
    .sort((a, b) => a.urgency - b.urgency)
    .slice(0, 4)
    .map(({ personId, name, firstName }) => ({ personId, name, firstName }));
  return { day, label: best.label, people };
}
