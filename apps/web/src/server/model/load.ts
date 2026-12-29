/**
 * Even out the load: when 30 people come due on one day, spread them so
 * each day has about `perDay` (Settings → Daily loop). Moving someone means
 * snoozing them until their new day; Undo puts the old snoozes back.
 */
import { eq, people, type Database } from '@crm/db';
import { addDays, planLoad, type LoadPlan } from '@crm/core/shared';
import { duePeople } from './today';
import { startOfDay } from './mutations';

/** How far ahead the plan looks, and so how far anyone can be pushed by people due later. */
export const HORIZON = 14;

export interface EvenOutPlan extends LoadPlan {
  dueToday: number;
  perDay: number;
  names: Map<string, string>;
}

/**
 * Who'd move where, most overdue (and starred) kept first. Changes nothing.
 * Pass `list` when the caller already has everyone due within `HORIZON` days.
 */
export function planEvenOut(
  db: Database,
  now: Date,
  today: string,
  perDay: number,
  list = duePeople(db, now, { withinDays: HORIZON }),
): EvenOutPlan {
  const items = list.map((p) => ({
    id: p.id,
    dueOn: p.dueInDays <= 0 ? today : addDays(today, p.dueInDays),
  }));
  const plan = planLoad(items, today, perDay, HORIZON);
  return {
    ...plan,
    dueToday: list.filter((p) => p.health === 'due').length,
    perDay,
    names: new Map(list.map((p) => [p.id, p.name])),
  };
}

export interface Snoozes {
  id: string;
  snoozedUntil: Date | null;
}

/** Snooze everyone the plan moves to their new day. Returns the old snoozes, for Undo. */
export function applyEvenOut(db: Database, plan: Pick<LoadPlan, 'moves'>): Snoozes[] {
  if (!plan.moves.length) return [];
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const moving = new Set(plan.moves.map((m) => m.id));
    const before = t
      .select({ id: people.id, snoozedUntil: people.snoozedUntil })
      .from(people)
      .all()
      .filter((p) => moving.has(p.id));
    for (const m of plan.moves) {
      t.update(people)
        .set({ snoozedUntil: startOfDay(m.to) })
        .where(eq(people.id, m.id))
        .run();
    }
    return before;
  });
}

export function restoreSnoozes(db: Database, before: Snoozes[]): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    for (const b of before) {
      t.update(people).set({ snoozedUntil: b.snoozedUntil }).where(eq(people.id, b.id)).run();
    }
  });
}
