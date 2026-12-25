/**
 * Even out the load: instead of 30 check-ins landing on one Monday, give
 * each day about `perDay`. Pure planning over who's due when; the web app
 * turns the plan into snoozes (which Undo puts back).
 */

import { addDays } from './checkin.js';

export interface LoadItem {
  id: string;
  /** The day they come due on their own (today when overdue). */
  dueOn: string;
}

export interface LoadMove {
  id: string;
  from: string;
  to: string;
}

export interface LoadPlan {
  /** People who move to a later day. Everyone else stays put. */
  moves: LoadMove[];
  /** The last day anyone lands on. */
  lastDay: string;
  /** People per day after the plan, from today. */
  perDayCounts: { day: string; n: number }[];
}

/**
 * Spread `items` (in priority order, most important first) so no day has
 * more than `perDay`. Nobody moves earlier than their own due day, so the
 * plan only ever postpones. Items due after `today + horizonDays` are left
 * alone.
 */
export function planLoad(
  items: LoadItem[],
  today: string,
  perDay: number,
  horizonDays = 14,
): LoadPlan {
  const cap = Math.max(1, Math.floor(perDay));
  const until = addDays(today, horizonDays);
  const taken = new Map<string, number>();
  const moves: LoadMove[] = [];
  let lastDay = today;
  // Earliest due first; within a day, the given priority order.
  const order = items
    .map((it, i) => ({ ...it, dueOn: it.dueOn < today ? today : it.dueOn, i }))
    .filter((it) => it.dueOn <= until)
    .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.i - b.i));
  // Earliest due first means every day between someone's own due day and the
  // last one filled is already full, so there's no need to walk them again.
  let filling = today;
  for (const it of order) {
    let day = it.dueOn > filling ? it.dueOn : filling;
    if ((taken.get(day) ?? 0) >= cap) day = addDays(day, 1);
    filling = day;
    taken.set(day, (taken.get(day) ?? 0) + 1);
    if (day !== it.dueOn) moves.push({ id: it.id, from: it.dueOn, to: day });
    if (day > lastDay) lastDay = day;
  }
  const perDayCounts = [...taken.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([day, n]) => ({ day, n }));
  return { moves, lastDay, perDayCounts };
}

/** Worth offering? Only when today is well over the target. */
export function isOverloaded(dueToday: number, perDay: number): boolean {
  return dueToday > Math.max(perDay + 2, Math.ceil(perDay * 1.5));
}
