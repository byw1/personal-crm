/**
 * Keeping in touch: given a cadence and the last touch, is someone fine, due
 * soon, or overdue? Used for the health dot, the Today screen and sorting.
 */

export type TouchHealth = 'ok' | 'soon' | 'due' | 'none';

/** The person's own cadence wins; 0 means never nudge. */
export function effectiveCadence(
  personCadence: number | null | undefined,
  circleCadence: number | null | undefined,
): number | null {
  if (personCadence === 0) return null;
  return personCadence ?? circleCadence ?? null;
}

export function touchHealth(
  lastTouchAt: Date | null | undefined,
  cadenceDays: number | null,
  now = new Date(),
  snoozedUntil?: Date | null,
): { health: TouchHealth; dueInDays: number | null } {
  if (!cadenceDays) return { health: 'none', dueInDays: null };
  if (snoozedUntil && snoozedUntil > now) {
    return { health: 'ok', dueInDays: Math.ceil((snoozedUntil.getTime() - now.getTime()) / 864e5) };
  }
  if (!lastTouchAt) return { health: 'due', dueInDays: 0 };
  const since = (now.getTime() - lastTouchAt.getTime()) / 864e5;
  const dueInDays = Math.ceil(cadenceDays - since);
  if (dueInDays <= 0) return { health: 'due', dueInDays };
  if (dueInDays <= Math.max(2, Math.round(cadenceDays * 0.2))) return { health: 'soon', dueInDays };
  return { health: 'ok', dueInDays };
}
