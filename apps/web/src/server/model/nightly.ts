/**
 * The nightly pass for the daily loop (run at about 3 a.m. by
 * server/ops/nightly-runner.ts, or from Settings → Daily loop): tidy up,
 * look for open loops (with Claude too, when that's on) and, if asked,
 * even out the coming days.
 */
import {
  and,
  eq,
  getSetting,
  gt,
  isNull,
  notes,
  people,
  setSetting,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import type { Complete } from '../ai/client';
import { findLoopsWithClaude, type LoopSource } from '../ai/smart';
import { runCleanup } from './cleanup';
import { applyEvenOut, planEvenOut } from './load';
import { loopSettings } from './loop-settings';
import { saveLoops, scanOpenLoops } from './loops';

const LAST_KEY = 'nightly.last';
const AI_SCANNED_KEY = 'loops.ai_scanned_at';

export interface NightlySummary {
  at: number;
  /** The calendar day it ran for, so it runs once a day. */
  day: string;
  cleaned: number | null;
  loops: number;
  aiLoops: number | null;
  aiError?: string;
  evenedOut: number | null;
}

export function lastNightly(db: Database): NightlySummary | null {
  return getSetting<NightlySummary>(db, LAST_KEY) ?? null;
}

/** Notes and touch logs written since Claude last looked (two weeks at most). */
export function loopSources(db: Database, now: Date): LoopSource[] {
  const last = getSetting<number>(db, AI_SCANNED_KEY);
  const since = new Date(Math.max(last ?? 0, now.getTime() - 14 * 864e5));
  const out: LoopSource[] = [];
  for (const n of db
    .select({ n: notes, p: people })
    .from(notes)
    .leftJoin(people, eq(people.id, notes.personId))
    .where(and(isNull(notes.deletedAt), gt(notes.updatedAt, since)))
    .limit(60)
    .all()) {
    if (n.p?.deletedAt) continue;
    out.push({
      kind: 'note',
      id: n.n.id,
      personId: n.n.personId,
      about: n.p ? n.p.nickname || n.p.firstName : null,
      text: n.n.body.replace(/@\[([^\]\n]+)\]\([^)]+\)/g, '$1'),
      at: n.n.createdAt,
    });
  }
  for (const t of db
    .select()
    .from(touches)
    .where(and(isNull(touches.deletedAt), gt(touches.updatedAt, since)))
    .limit(60)
    .all()) {
    if (!t.body || t.body.length < 15) continue;
    const who = db
      .select({ p: people })
      .from(touchPeople)
      .innerJoin(people, eq(people.id, touchPeople.personId))
      .where(eq(touchPeople.touchId, t.id))
      .all();
    out.push({
      kind: 'touch',
      id: t.id,
      personId: who[0]?.p.id ?? null,
      about: who.length === 1 ? who[0]!.p.nickname || who[0]!.p.firstName : null,
      text: t.body,
      at: t.occurredAt,
    });
  }
  return out;
}

/** Ask Claude about what's new since it last looked, and save what it finds. */
export async function claudeLoopPass(
  db: Database,
  complete: Complete,
  now: Date,
  today: string,
): Promise<number> {
  const sources = loopSources(db, now);
  const found = await findLoopsWithClaude(complete, sources, today);
  const added = saveLoops(db, found);
  setSetting(db, AI_SCANNED_KEY, now.getTime());
  return added;
}

export async function nightlyPass(
  db: Database,
  now: Date,
  today: string,
  complete: Complete | null,
): Promise<NightlySummary> {
  const s = loopSettings(db);
  const summary: NightlySummary = {
    at: now.getTime(),
    day: today,
    cleaned: null,
    loops: 0,
    aiLoops: null,
    evenedOut: null,
  };
  if (s.nightlyCleanup) summary.cleaned = runCleanup(db, now).changes.length;
  if (s.findLoops) {
    summary.loops = scanOpenLoops(db, now, today);
    if (complete) {
      try {
        summary.aiLoops = await claudeLoopPass(db, complete, now, today);
      } catch (err) {
        summary.aiError = err instanceof Error ? err.message : String(err);
      }
    }
  }
  if (s.autoEvenOut) {
    const plan = planEvenOut(db, now, today, s.perDay);
    applyEvenOut(db, plan);
    summary.evenedOut = plan.moves.length;
  }
  setSetting(db, LAST_KEY, summary);
  return summary;
}
