/**
 * Reads for the Insights page and the stats on a person's page. Everything
 * starts from two narrow queries (who was at which touch, and when; and the
 * people list), then the maths in `@crm/core` runs in memory. A personal
 * CRM has thousands of touches, not millions, so one pass over
 * `(person, time)` pairs beats a dozen GROUP BYs and keeps SQLite idle.
 */
import {
  and,
  circles,
  eq,
  gte,
  isNull,
  lt,
  notes,
  people,
  relationships,
  sql,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import {
  driftOf,
  effectiveCadence,
  fullName,
  gapsInDays,
  mean,
  median,
  monthlyCounts,
  onTimeCheckIns,
  touchHealth,
  trailingOk,
  weekStreak,
  weeklyCounts,
  type Drift,
  type Streak,
  type WeekCount,
} from '@crm/core/shared';

const DAY = 864e5;

type CircleRef = { id: string; name: string; color: string };

interface PersonRow {
  id: string;
  name: string;
  firstName: string;
  circle: CircleRef | null;
  circleCadence: number | null;
  cadence: number | null;
  lastTouchAt: Date | null;
  createdAt: Date;
  snoozedUntil: Date | null;
  introducedById: string | null;
  metOn: string | null;
}

interface TouchRow {
  id: string;
  at: number;
  kind: string;
  people: string[];
}

/** Everyone live (not archived or trashed), with circle and cadence. */
function livePeople(db: Database): PersonRow[] {
  return db
    .select({
      p: {
        id: people.id,
        firstName: people.firstName,
        lastName: people.lastName,
        nickname: people.nickname,
        cadenceDays: people.cadenceDays,
        lastTouchAt: people.lastTouchAt,
        createdAt: people.createdAt,
        snoozedUntil: people.snoozedUntil,
        introducedById: people.introducedById,
        metOn: people.metOn,
      },
      c: {
        id: circles.id,
        name: circles.name,
        color: circles.color,
        cadenceDays: circles.cadenceDays,
      },
    })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(and(isNull(people.deletedAt), isNull(people.archivedAt)))
    .all()
    .map(({ p, c }) => ({
      id: p.id,
      name: fullName(p),
      firstName: p.nickname || p.firstName,
      circle: c ? { id: c.id, name: c.name, color: c.color } : null,
      circleCadence: c?.cadenceDays ?? null,
      cadence: effectiveCadence(p.cadenceDays, c?.cadenceDays),
      lastTouchAt: p.lastTouchAt,
      createdAt: p.createdAt,
      snoozedUntil: p.snoozedUntil,
      introducedById: p.introducedById,
      metOn: p.metOn,
    }));
}

/**
 * Every live touch with who was there, oldest first. One indexed join,
 * read as plain rows (`.values()`) so a big history costs milliseconds.
 */
function allTouches(db: Database): TouchRow[] {
  const rows = db
    .select({
      id: touches.id,
      at: sql<number>`touches.occurred_at`,
      kind: touches.kind,
      personId: touchPeople.personId,
    })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(isNull(touches.deletedAt))
    .orderBy(touches.occurredAt, touches.id)
    .values() as unknown as [string, number, string, string][];
  const out: TouchRow[] = [];
  let last: TouchRow | undefined;
  for (const [id, at, kind, personId] of rows) {
    // Ordered by (time, id), so a touch's people arrive together.
    if (last?.id !== id) {
      last = { id, at, kind, people: [] };
      out.push(last);
    }
    last.people.push(personId);
  }
  return out;
}

function timesByPerson(list: TouchRow[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const t of list) {
    for (const p of t.people) {
      const a = m.get(p);
      if (a) a.push(t.at);
      else m.set(p, [t.at]);
    }
  }
  return m;
}

// ─── Insights page ────────────────────────────────────────────────────────────

export type CircleStatus = 'on-track' | 'slipping' | 'overdue' | 'no-cadence';

export interface CircleHealth {
  circle: CircleRef & { cadenceDays: number | null };
  members: number;
  ok: number;
  soon: number;
  due: number;
  status: CircleStatus;
  /** The few most overdue, for a quick link. */
  mostOverdue: { id: string; name: string; dueInDays: number }[];
}

export interface DriftingPerson extends Drift {
  id: string;
  name: string;
  circle: CircleRef | null;
}

export interface Connector {
  id: string;
  name: string;
  connections: number;
  /** Where the links come from, for the tooltip. */
  via: { relationships: number; together: number; introductions: number };
}

export interface Introducer {
  id: string;
  name: string;
  introduced: number;
  /** Of those, how many you've been in touch with in the last 90 days. */
  stillInTouch: number;
}

export interface Insights {
  trend: (WeekCount & { people: number })[];
  /** Average touches a week over the trend window, and the 4 weeks before now. */
  avgPerWeek: number;
  recentAvgPerWeek: number;
  streak: Streak;
  checkIns: {
    /** On-time share of check-ins in the last 90 days, 0..1, null with none. */
    rate: number | null;
    onTime: number;
    total: number;
    /** On-time check-ins in a row, across everyone. */
    streak: number;
  };
  circles: CircleHealth[];
  drifting: DriftingPerson[];
  connectors: Connector[];
  introducers: Introducer[];
  totals: { people: number; touches: number };
}

/** Everything on /insights in one read. `weeks` sets the trend length. */
/** The two reads both views start from; load once and pass to both. */
export interface InsightsData {
  folks: PersonRow[];
  list: TouchRow[];
}

export function loadInsightsData(db: Database): InsightsData {
  return { folks: livePeople(db), list: allTouches(db) };
}

export function getInsights(
  db: Database,
  now: Date,
  weeks = 26,
  data: InsightsData = loadInsightsData(db),
): Insights {
  const { folks, list } = data;
  const live = new Map(folks.map((p) => [p.id, p]));
  const byPerson = timesByPerson(list);

  // Trend: touches (events) and distinct people reached, per week.
  const trend = weeklyCounts(
    list.map((t) => t.at),
    now,
    weeks,
  ).map((w) => ({ ...w, people: 0 }));
  if (trend.length) {
    const first = trend[0]!.start.getTime();
    const sets = trend.map(() => new Set<string>());
    let i = 0;
    for (const t of list) {
      // `list` is sorted, so walk the weeks forward alongside it.
      if (t.at < first || t.at > now.getTime()) continue;
      while (i < trend.length - 1 && trend[i + 1]!.start.getTime() <= t.at) i++;
      for (const p of t.people) sets[i]!.add(p);
    }
    trend.forEach((w, i) => (w.people = sets[i]!.size));
  }
  const full = trend.slice(0, -1); // the current week is partial
  const avgPerWeek = mean(full.map((w) => w.count)) ?? 0;
  const recentAvgPerWeek = mean(full.slice(-4).map((w) => w.count)) ?? 0;

  // Check-ins: was each one within the person's cadence?
  const since = now.getTime() - 90 * DAY;
  const marks: { at: number; ok: boolean }[] = [];
  let onTime = 0;
  let total = 0;
  for (const p of folks) {
    if (!p.cadence) continue;
    const times = byPerson.get(p.id);
    if (!times) continue;
    const r = onTimeCheckIns(times, p.cadence, since);
    onTime += r.onTime;
    total += r.total;
    marks.push(...r.marks);
  }
  marks.sort((a, b) => a.at - b.at);

  // Circle health from the same rule as the dots and Today.
  const circleRows = db.select().from(circles).orderBy(circles.sort).all();
  const circleHealth: CircleHealth[] = circleRows.map((c) => {
    const members = folks.filter((p) => p.circle?.id === c.id);
    let ok = 0;
    let soon = 0;
    let due = 0;
    const overdue: { id: string; name: string; dueInDays: number }[] = [];
    for (const p of members) {
      if (!p.cadence) continue;
      const h = touchHealth(p.lastTouchAt ?? p.createdAt, p.cadence, now, p.snoozedUntil);
      if (h.health === 'ok') ok++;
      else if (h.health === 'soon') soon++;
      else if (h.health === 'due') {
        due++;
        overdue.push({ id: p.id, name: p.name, dueInDays: h.dueInDays ?? 0 });
      }
    }
    const tracked = ok + soon + due;
    const status: CircleStatus = !c.cadenceDays
      ? 'no-cadence'
      : due === 0
        ? 'on-track'
        : due / Math.max(1, tracked) <= 0.25
          ? 'slipping'
          : 'overdue';
    return {
      circle: { id: c.id, name: c.name, color: c.color, cadenceDays: c.cadenceDays },
      members: members.length,
      ok,
      soon,
      due,
      status,
      mostOverdue: overdue.sort((a, b) => a.dueInDays - b.dueInDays).slice(0, 3),
    };
  });

  // Drifting: much longer than their own usual gap.
  const drifting: DriftingPerson[] = [];
  for (const p of folks) {
    if (p.snoozedUntil && p.snoozedUntil > now) continue;
    const d = driftOf(byPerson.get(p.id) ?? [], now);
    if (d) drifting.push({ id: p.id, name: p.name, circle: p.circle, ...d });
  }
  drifting.sort((a, b) => b.ratio - a.ratio);

  return {
    trend,
    avgPerWeek,
    recentAvgPerWeek,
    streak: weekStreak(
      list.map((t) => t.at),
      now,
    ),
    checkIns: {
      rate: total ? onTime / total : null,
      onTime,
      total,
      streak: trailingOk(marks),
    },
    circles: circleHealth,
    drifting: drifting.slice(0, 8),
    connectors: connectors(db, folks, live, list),
    introducers: introducers(folks, live, now),
    totals: { people: folks.length, touches: list.length },
  };
}

/**
 * Who links the most people you know: relationships either way, being at
 * the same touch (a dinner, a group call), and introductions either way.
 */
function connectors(
  db: Database,
  folks: PersonRow[],
  live: Map<string, PersonRow>,
  list: TouchRow[],
): Connector[] {
  const links = new Map<string, Set<string>>();
  const via = new Map<string, Connector['via']>();
  const add = (a: string, b: string, kind: keyof Connector['via']) => {
    if (a === b || !live.has(a) || !live.has(b)) return;
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const) {
      let s = links.get(x);
      if (!s) links.set(x, (s = new Set()));
      if (s.has(y)) continue;
      s.add(y);
      let v = via.get(x);
      if (!v) via.set(x, (v = { relationships: 0, together: 0, introductions: 0 }));
      v[kind]++;
    }
  };
  for (const r of db
    .select({ a: relationships.personId, b: relationships.relatedPersonId })
    .from(relationships)
    .all()) {
    if (r.b) add(r.a, r.b, 'relationships');
  }
  for (const p of folks) if (p.introducedById) add(p.id, p.introducedById, 'introductions');
  for (const t of list) {
    if (t.people.length < 2 || t.people.length > 12) continue; // a conference isn't a friendship
    for (let i = 0; i < t.people.length; i++)
      for (let j = i + 1; j < t.people.length; j++) add(t.people[i]!, t.people[j]!, 'together');
  }
  return [...links.entries()]
    .map(([id, s]) => ({
      id,
      name: live.get(id)!.name,
      connections: s.size,
      via: via.get(id)!,
    }))
    .filter((c) => c.connections >= 2)
    .sort((a, b) => b.connections - a.connections || a.name.localeCompare(b.name))
    .slice(0, 8);
}

function introducers(folks: PersonRow[], live: Map<string, PersonRow>, now: Date): Introducer[] {
  const recent = now.getTime() - 90 * DAY;
  const counts = new Map<string, { introduced: number; stillInTouch: number }>();
  for (const p of folks) {
    if (!p.introducedById || !live.has(p.introducedById)) continue;
    const c = counts.get(p.introducedById) ?? { introduced: 0, stillInTouch: 0 };
    c.introduced++;
    if ((p.lastTouchAt?.getTime() ?? -Infinity) >= recent) c.stillInTouch++;
    counts.set(p.introducedById, c);
  }
  return [...counts.entries()]
    .map(([id, c]) => ({ id, name: live.get(id)!.name, ...c }))
    .sort((a, b) => b.introduced - a.introduced || a.name.localeCompare(b.name))
    .slice(0, 8);
}

// ─── Yearly recap ─────────────────────────────────────────────────────────────

export interface Recap {
  year: number;
  /** Years with any data, newest first, for the picker. */
  years: number[];
  touches: number;
  peopleReached: number;
  byKind: { kind: string; count: number }[];
  months: number[];
  busiestMonth: number | null;
  top: { id: string; name: string; count: number }[];
  newPeople: number;
  metThisYear: { id: string; name: string }[];
  reconnected: { id: string; name: string; gapDays: number }[];
  notes: number;
  longestStreak: number;
  /** True while the year is still going. */
  partial: boolean;
}

export function getRecap(
  db: Database,
  year: number,
  now: Date,
  data: InsightsData = loadInsightsData(db),
): Recap {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  const { folks, list } = data;
  const live = new Map(folks.map((p) => [p.id, p]));
  const inYear = list.filter((t) => t.at >= start && t.at < end);

  const counts = new Map<string, number>();
  const kinds = new Map<string, number>();
  for (const t of inYear) {
    kinds.set(t.kind, (kinds.get(t.kind) ?? 0) + 1);
    for (const p of t.people) if (live.has(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const months = monthlyCounts(
    inYear.map((t) => t.at),
    year,
  );
  const max = Math.max(...months);

  // Back in touch after a year or more apart.
  const reconnected: Recap['reconnected'] = [];
  for (const [id, times] of timesByPerson(list)) {
    const p = live.get(id);
    if (!p) continue;
    for (let i = 1; i < times.length; i++) {
      const t = times[i]!;
      if (t < start || t >= end) continue;
      const gap = (t - times[i - 1]!) / DAY;
      if (gap >= 365) {
        reconnected.push({ id, name: p.name, gapDays: Math.round(gap) });
        break;
      }
    }
  }

  const newPeople = db
    .select({ n: sql<number>`count(*)` })
    .from(people)
    .where(
      and(
        isNull(people.deletedAt),
        gte(people.createdAt, new Date(start)),
        lt(people.createdAt, new Date(end)),
      ),
    )
    .get()!.n;
  const noteCount = db
    .select({ n: sql<number>`count(*)` })
    .from(notes)
    .where(
      and(
        isNull(notes.deletedAt),
        gte(notes.createdAt, new Date(start)),
        lt(notes.createdAt, new Date(end)),
      ),
    )
    .get()!.n;

  // Years with data: touches, or people added.
  const firstPerson = db
    .select({ at: sql<number | null>`min(${people.createdAt})` })
    .from(people)
    .where(isNull(people.deletedAt))
    .get()?.at;
  const firstAt = Math.min(list[0]?.at ?? Infinity, firstPerson ?? Infinity);
  const thisYear = now.getFullYear();
  const fromYear = Number.isFinite(firstAt) ? new Date(firstAt).getFullYear() : thisYear;
  const years: number[] = [];
  for (let y = thisYear; y >= Math.min(fromYear, thisYear); y--) years.push(y);

  return {
    year,
    years,
    touches: inYear.length,
    peopleReached: counts.size,
    byKind: [...kinds.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count),
    months,
    busiestMonth: max > 0 ? months.indexOf(max) : null,
    top: [...counts.entries()]
      .map(([id, count]) => ({ id, name: live.get(id)!.name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 5),
    newPeople,
    metThisYear: folks
      .filter((p) => p.metOn?.startsWith(String(year)))
      .map((p) => ({ id: p.id, name: p.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    reconnected: reconnected.sort((a, b) => b.gapDays - a.gapDays).slice(0, 6),
    notes: noteCount,
    longestStreak: weekStreak(
      inYear.map((t) => t.at),
      new Date(Math.min(end - 1, now.getTime())),
    ).longest,
    partial: year === thisYear,
  };
}

// ─── One person ───────────────────────────────────────────────────────────────

export interface PersonStats {
  /** Last 52 weeks, oldest first. */
  weeks: WeekCount[];
  total: number;
  lastYear: number;
  firstAt: Date | null;
  /** Mean and median days between touches; null with fewer than 2. */
  avgGap: number | null;
  medianGap: number | null;
  cadence: number | null;
  /** On-time share of every check-in on record, with a cadence. */
  onTime: { onTime: number; total: number } | null;
  topKind: string | null;
}

/** The numbers for one person's page: one indexed query on their touches. */
export function getPersonStats(
  db: Database,
  personId: string,
  cadence: number | null,
  now: Date,
): PersonStats {
  const rows = db
    .select({ at: touches.occurredAt, kind: touches.kind })
    .from(touchPeople)
    .innerJoin(touches, eq(touches.id, touchPeople.touchId))
    .where(and(eq(touchPeople.personId, personId), isNull(touches.deletedAt)))
    .orderBy(touches.occurredAt)
    .all();
  const times = rows.map((r) => r.at.getTime());
  const kinds = new Map<string, number>();
  for (const r of rows) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);
  const gaps = gapsInDays(times);
  const yearAgo = now.getTime() - 365 * DAY;
  const on = cadence ? onTimeCheckIns(times, cadence) : null;
  return {
    weeks: weeklyCounts(times, now, 52),
    total: times.length,
    lastYear: times.filter((t) => t >= yearAgo && t <= now.getTime()).length,
    firstAt: times.length ? new Date(times[0]!) : null,
    avgGap: mean(gaps),
    medianGap: median(gaps),
    cadence,
    onTime: on && on.total ? { onTime: on.onTime, total: on.total } : null,
    topKind: [...kinds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
  };
}
