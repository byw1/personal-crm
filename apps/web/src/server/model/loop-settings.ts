/**
 * Settings for the smarter daily loop (Settings → Daily loop): how many
 * check-ins a day to aim for, and what the nightly pass may do by itself.
 */
import { getSetting, setSetting, type Database } from '@crm/db';

export interface LoopSettings {
  /** Check-ins a day to aim for when evening out the load. */
  perDay: number;
  /** Even out the load by itself every night. */
  autoEvenOut: boolean;
  /** Tidy phone formats, emails and names every night (with Undo). */
  nightlyCleanup: boolean;
  /** Look for promises in new notes and touch logs. */
  findLoops: boolean;
}

export const LOOP_DEFAULTS: LoopSettings = {
  perDay: 3,
  autoEvenOut: false,
  nightlyCleanup: true,
  findLoops: true,
};

const KEY = 'loop.settings';

export function loopSettings(db: Database): LoopSettings {
  const s = getSetting<Partial<LoopSettings>>(db, KEY) ?? {};
  const perDay = Number(s.perDay);
  return {
    perDay:
      Number.isFinite(perDay) && perDay >= 1 && perDay <= 50
        ? Math.round(perDay)
        : LOOP_DEFAULTS.perDay,
    autoEvenOut: typeof s.autoEvenOut === 'boolean' ? s.autoEvenOut : LOOP_DEFAULTS.autoEvenOut,
    nightlyCleanup:
      typeof s.nightlyCleanup === 'boolean' ? s.nightlyCleanup : LOOP_DEFAULTS.nightlyCleanup,
    findLoops: typeof s.findLoops === 'boolean' ? s.findLoops : LOOP_DEFAULTS.findLoops,
  };
}

export function saveLoopSettings(db: Database, patch: Partial<LoopSettings>): LoopSettings {
  const next = { ...loopSettings(db), ...patch };
  setSetting(db, KEY, next);
  return loopSettings(db);
}
