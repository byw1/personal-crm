/**
 * Adaptive cadences: for each person, compare how often you really talk
 * (`fitCadence` in @crm/core) with their cadence, and suggest one that
 * fits. Applying sets the person's own cadence; Undo puts the old one back.
 * Dismissed suggestions stay hidden until the suggestion itself changes.
 */
import {
  and,
  circles,
  eq,
  getSetting,
  isNull,
  people,
  setSetting,
  sql,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { effectiveCadence, fitCadence, fullName, type CadenceFit } from '@crm/core/shared';

const DISMISSED_KEY = 'cadence.dismissed';

export interface CadenceSuggestion extends CadenceFit {
  personId: string;
  name: string;
  current: number | null;
  /** True when the current cadence comes from their circle, not set on them. */
  fromCircle: boolean;
  circle: string | null;
}

function dismissed(db: Database): Record<string, number> {
  return getSetting<Record<string, number>>(db, DISMISSED_KEY) ?? {};
}

function timesByPerson(db: Database, personId?: string): Map<string, number[]> {
  const rows = db
    .select({ personId: touchPeople.personId, at: sql<number>`${touches.occurredAt}` })
    .from(touchPeople)
    .innerJoin(touches, eq(touches.id, touchPeople.touchId))
    .where(
      and(isNull(touches.deletedAt), personId ? eq(touchPeople.personId, personId) : undefined),
    )
    .all();
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const list = out.get(r.personId) ?? [];
    list.push(r.at);
    out.set(r.personId, list);
  }
  return out;
}

/** Everyone whose rhythm doesn't match their cadence, most history first. */
export function cadenceSuggestions(
  db: Database,
  now: Date,
  personId?: string,
): CadenceSuggestion[] {
  const times = timesByPerson(db, personId);
  const hidden = dismissed(db);
  const rows = db
    .select({
      p: {
        id: people.id,
        firstName: people.firstName,
        lastName: people.lastName,
        cadenceDays: people.cadenceDays,
      },
      c: { name: circles.name, cadenceDays: circles.cadenceDays },
    })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(
      and(
        isNull(people.deletedAt),
        isNull(people.archivedAt),
        personId ? eq(people.id, personId) : undefined,
      ),
    )
    .all();
  const out: CadenceSuggestion[] = [];
  for (const { p, c } of rows) {
    // 0 means "never nudge": a choice, not a guess.
    if (p.cadenceDays === 0) continue;
    const t = times.get(p.id);
    if (!t || t.length < 4) continue;
    const current = effectiveCadence(p.cadenceDays, c?.cadenceDays);
    const fit = fitCadence(t, current, now);
    if (!fit || hidden[p.id] === fit.days) continue;
    out.push({
      ...fit,
      personId: p.id,
      name: fullName(p),
      current,
      fromCircle: p.cadenceDays == null && current != null,
      circle: c?.name ?? null,
    });
  }
  return out.sort((a, b) => b.touches - a.touches || a.name.localeCompare(b.name));
}

/** Set suggested cadences. Returns each person's old cadence, for Undo. */
export function applyCadences(
  db: Database,
  changes: { personId: string; days: number }[],
): { personId: string; cadenceDays: number | null }[] {
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const before: { personId: string; cadenceDays: number | null }[] = [];
    for (const ch of changes) {
      const p = t
        .select({ cadenceDays: people.cadenceDays })
        .from(people)
        .where(eq(people.id, ch.personId))
        .get();
      if (!p) continue;
      before.push({ personId: ch.personId, cadenceDays: p.cadenceDays });
      t.update(people).set({ cadenceDays: ch.days }).where(eq(people.id, ch.personId)).run();
    }
    return before;
  });
}

export function restoreCadences(
  db: Database,
  before: { personId: string; cadenceDays: number | null }[],
): void {
  for (const b of before) {
    db.update(people).set({ cadenceDays: b.cadenceDays }).where(eq(people.id, b.personId)).run();
  }
}

export function dismissCadenceSuggestion(db: Database, personId: string, days: number): void {
  setSetting(db, DISMISSED_KEY, { ...dismissed(db), [personId]: days });
}

export function undismissCadenceSuggestion(db: Database, personId: string): void {
  const d = dismissed(db);
  delete d[personId];
  setSetting(db, DISMISSED_KEY, d);
}
