/**
 * The nightly pass for the daily loop (run at about 3 a.m. by
 * server/ops/nightly-runner.ts, or from Settings → Daily loop): tidy up,
 * look for open loops and, if asked,
 * even out the coming days.
 */
import { getSetting, setSetting, type Database } from '@crm/db';
import { runCleanup } from './cleanup';
import { applyEvenOut, planEvenOut } from './load';
import { loopSettings } from './loop-settings';
import { scanOpenLoops } from './loops';

const LAST_KEY = 'nightly.last';

export interface NightlySummary {
  at: number;
  /** The calendar day it ran for, so it runs once a day. */
  day: string;
  cleaned: number | null;
  loops: number;
  evenedOut: number | null;
}

export function lastNightly(db: Database): NightlySummary | null {
  return getSetting<NightlySummary>(db, LAST_KEY) ?? null;
}

export function nightlyPass(db: Database, now: Date, today: string): NightlySummary {
  const s = loopSettings(db);
  const summary: NightlySummary = {
    at: now.getTime(),
    day: today,
    cleaned: null,
    loops: 0,
    evenedOut: null,
  };
  if (s.nightlyCleanup) summary.cleaned = runCleanup(db, now).changes.length;
  if (s.findLoops) summary.loops = scanOpenLoops(db, now, today);
  if (s.autoEvenOut) {
    const plan = planEvenOut(db, now, today, s.perDay);
    applyEvenOut(db, plan);
    summary.evenedOut = plan.moves.length;
  }
  setSetting(db, LAST_KEY, summary);
  return summary;
}
