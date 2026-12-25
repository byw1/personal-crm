/**
 * Sort people into circles from how often you're actually in touch
 * (/circles/suggest). Reads touches (logged by hand, from meetings, and the
 * texts and calls the Mac app logs) and the Mac's message and call counts.
 * Suggests only; nothing moves until you apply it.
 */
import {
  and,
  asc,
  circles,
  commDays,
  eq,
  gte,
  inArray,
  isNull,
  people,
  sql,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { fullName } from '@crm/core';
import { personByHandle } from './messages';

export interface CircleTierSizes {
  /** How many people the closest circle should hold at most. */
  inner: number;
  /** And the next one. */
  close: number;
}

export const DEFAULT_TIER_SIZES: CircleTierSizes = { inner: 12, close: 40 };

export interface Activity {
  /** Days in the last 90 you were in touch at all. */
  days90: number;
  /** Days in the last year. */
  days365: number;
  /** Messages both ways in the last 90 days. */
  messages90: number;
  /** Call minutes in the last 90 days. */
  callMinutes90: number;
}

export interface CircleMove {
  personId: string;
  name: string;
  fromId: string | null;
  fromName: string | null;
  toId: string;
  toName: string;
  /** A short "why", e.g. "In touch 31 days of the last 90 · 412 messages". */
  why: string;
  score: number;
  activity: Activity;
  /** Into a closer circle, or into one at all. */
  up: boolean;
}

export interface CircleSuggestions {
  moves: CircleMove[];
  /** People with any activity in the last year (the ones ranked). */
  ranked: number;
  /** Whether message or call counts from the Mac fed in. */
  usedMessages: boolean;
  tiers: { id: string; name: string }[];
}

/** How strongly you're in touch: recent days count most. */
export function activityScore(a: Activity): number {
  return (
    a.days90 * 3 + a.days365 + Math.log1p(a.messages90) * 2 + Math.min(a.callMinutes90, 600) / 20
  );
}

function why(a: Activity): string {
  const bits = [`In touch ${a.days90} day${a.days90 === 1 ? '' : 's'} of the last 90`];
  if (a.messages90) bits.push(`${a.messages90} message${a.messages90 === 1 ? '' : 's'}`);
  if (a.callMinutes90) bits.push(`${a.callMinutes90} min on calls`);
  if (!a.days90 && a.days365) bits[0] = `In touch ${a.days365} days this year`;
  return bits.join(' · ');
}

const dayKey = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Each live person's activity over the last year (only people with some). */
export function activityByPerson(db: Database, now = new Date()): Map<string, Activity> {
  const yearAgo = new Date(+now - 365 * 86400_000);
  const d90 = dayKey(new Date(+now - 90 * 86400_000));
  const days = new Map<string, Set<string>>();
  const out = new Map<string, Activity>();
  const get = (id: string) => {
    let a = out.get(id);
    if (!a) out.set(id, (a = { days90: 0, days365: 0, messages90: 0, callMinutes90: 0 }));
    return a;
  };
  const addDay = (id: string, day: string) => {
    let s = days.get(id);
    if (!s) days.set(id, (s = new Set()));
    s.add(day);
  };

  // Touches: one row per person per day (SQLite does the grouping).
  const touchDay = sql<string>`date(${touches.occurredAt} / 1000, 'unixepoch', 'localtime')`;
  for (const r of db
    .select({
      personId: touchPeople.personId,
      day: touchDay,
    })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(and(isNull(touches.deletedAt), gte(touches.occurredAt, yearAgo)))
    .groupBy(touchPeople.personId, touchDay)
    .all())
    addDay(r.personId, r.day);

  // The Mac's counts: a day with messages both ways or a call counts too.
  const owners = personByHandle(db);
  if (owners.size) {
    for (const r of db
      .select()
      .from(commDays)
      .where(gte(commDays.day, dayKey(yearAgo)))
      .all()) {
      const id = owners.get(r.handle);
      if (!id) continue;
      const talked = r.channel === 'call' ? r.seconds > 0 : r.inbound > 0 && r.outbound > 0;
      if (talked || r.outbound > 0) addDay(id, r.day);
      if (r.day >= d90) {
        const a = get(id);
        if (r.channel === 'message') a.messages90 += r.inbound + r.outbound;
        else a.callMinutes90 += Math.round(r.seconds / 60);
      }
    }
  }

  for (const [id, set] of days) {
    const a = get(id);
    a.days365 = set.size;
    for (const d of set) if (d >= d90) a.days90++;
  }
  return out;
}

/**
 * Suggested moves: the most-in-touch people go to the first circle (up to
 * `inner`), the next to the second (up to `close`), anyone else you were in
 * touch with this year to the third. People with no contact this year, and
 * people already where they'd go, aren't listed. Circles are taken in their
 * sort order, so renamed circles still work; with fewer than three, the
 * missing tiers are skipped.
 */
export function suggestCircles(
  db: Database,
  now = new Date(),
  sizes: CircleTierSizes = DEFAULT_TIER_SIZES,
): CircleSuggestions {
  const tiers = db
    .select({ id: circles.id, name: circles.name })
    .from(circles)
    .orderBy(asc(circles.sort))
    .all()
    .slice(0, 3);
  const activity = activityByPerson(db, now);
  const usedMessages =
    (db
      .select({ n: sql<number>`count(*)` })
      .from(commDays)
      .get()?.n ?? 0) > 0;
  if (!tiers.length || !activity.size) return { moves: [], ranked: 0, usedMessages, tiers };

  const ids = [...activity.keys()];
  const rows: {
    id: string;
    firstName: string;
    lastName: string | null;
    circleId: string | null;
  }[] = [];
  for (let i = 0; i < ids.length; i += 500)
    rows.push(
      ...db
        .select({
          id: people.id,
          firstName: people.firstName,
          lastName: people.lastName,
          circleId: people.circleId,
        })
        .from(people)
        .where(
          and(
            inArray(people.id, ids.slice(i, i + 500)),
            isNull(people.deletedAt),
            isNull(people.archivedAt),
          ),
        )
        .all(),
    );

  const ranked = rows
    .map((p) => {
      const a = activity.get(p.id)!;
      return { p, a, score: activityScore(a) };
    })
    .filter((r) => r.a.days365 > 0)
    .sort((x, y) => y.score - x.score || x.p.firstName.localeCompare(y.p.firstName));

  const names = new Map(
    db
      .select({ id: circles.id, name: circles.name })
      .from(circles)
      .all()
      .map((c) => [c.id, c.name]),
  );
  const order = new Map(tiers.map((t, i) => [t.id, i]));
  const tierOf = (id: string | null) => (id ? (order.get(id) ?? 99) : 99);
  const moves: CircleMove[] = [];
  let inner = 0;
  let close = 0;
  for (const { p, a, score } of ranked) {
    let tier: number;
    // The closest circles need recent, repeated contact, not one busy week.
    if (inner < sizes.inner && a.days90 >= 4 && tiers.length >= 1) {
      tier = 0;
      inner++;
    } else if (close < sizes.close && a.days90 >= 1 && tiers.length >= 2) {
      tier = 1;
      close++;
    } else tier = Math.min(2, tiers.length - 1);
    const to = tiers[tier]!;
    if (p.circleId === to.id) continue;
    moves.push({
      personId: p.id,
      name: fullName(p),
      fromId: p.circleId,
      fromName: p.circleId ? (names.get(p.circleId) ?? null) : null,
      toId: to.id,
      toName: to.name,
      why: why(a),
      score,
      activity: a,
      up: tier < tierOf(p.circleId),
    });
  }
  return { moves, ranked: ranked.length, usedMessages, tiers };
}

/** Moves into one circle: the first few by name, and how many more there are. */
export interface CircleMoveGroup {
  toId: string;
  toName: string;
  total: number;
  shown: CircleMove[];
  /** Moves not shown, split by direction, since only moves closer start out ticked. */
  rest: { up: number; down: number };
}

/** Group moves by circle, naming at most `limit` in each, so the page stays light. */
export function groupMoves(moves: CircleMove[], limit: number): CircleMoveGroup[] {
  const groups = new Map<string, CircleMoveGroup>();
  for (const m of moves) {
    let g = groups.get(m.toId);
    if (!g) {
      g = { toId: m.toId, toName: m.toName, total: 0, shown: [], rest: { up: 0, down: 0 } };
      groups.set(m.toId, g);
    }
    g.total++;
    if (g.shown.length < limit) g.shown.push(m);
    else g.rest[m.up ? 'up' : 'down']++;
  }
  return [...groups.values()];
}

/** "Everyone else" in a group: the moves into `toId` going `up` that weren't shown by name. */
export interface RestOfGroup {
  toId: string;
  up: boolean;
}

/** The moves behind ticked "and N more" rows, leaving out the people shown by name. */
export function restMoves(
  moves: CircleMove[],
  rest: RestOfGroup[],
  shown: string[],
): { personId: string; circleId: string }[] {
  const want = new Set(rest.map((r) => `${r.toId}:${r.up}`));
  const named = new Set(shown);
  return moves
    .filter((m) => want.has(`${m.toId}:${m.up}`) && !named.has(m.personId))
    .map((m) => ({ personId: m.personId, circleId: m.toId }));
}

/** Move people; returns each one's circle before, for Undo. */
export function applyCircleMoves(
  db: Database,
  moves: { personId: string; circleId: string }[],
): { personId: string; circleId: string | null }[] {
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const valid = new Set(
      t
        .select({ id: circles.id })
        .from(circles)
        .all()
        .map((c) => c.id),
    );
    const before: { personId: string; circleId: string | null }[] = [];
    for (const m of moves) {
      if (!valid.has(m.circleId)) continue;
      const row = t
        .select({ circleId: people.circleId })
        .from(people)
        .where(and(eq(people.id, m.personId), isNull(people.deletedAt)))
        .get();
      if (!row) continue;
      before.push({ personId: m.personId, circleId: row.circleId });
      t.update(people).set({ circleId: m.circleId }).where(eq(people.id, m.personId)).run();
    }
    return before;
  });
}

export function restoreCircles(
  db: Database,
  before: { personId: string; circleId: string | null }[],
): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    for (const b of before)
      t.update(people).set({ circleId: b.circleId }).where(eq(people.id, b.personId)).run();
  });
}
