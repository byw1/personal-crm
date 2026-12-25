/**
 * Reads for the daily loop: who's due for a check-in, reminders due,
 * dates coming up and what happened lately. Plain functions over a
 * `Database` with `now` passed in, so tests can pin the day.
 */
import {
  and,
  asc,
  circles,
  contactMethods,
  count,
  desc,
  eq,
  gt,
  gte,
  importantDates,
  inArray,
  isNotNull,
  isNull,
  lte,
  notes,
  or,
  people,
  reminders,
  sql,
  talkingPoints,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import {
  addDays,
  daysBetween,
  effectiveCadence,
  fullName,
  nextOccurrence,
  touchHealth,
  type TouchHealth,
} from '@crm/core/shared';
import { lastReviewFinished } from './mutations';

/**
 * Today reads thousands of people to find the few it shows, so it asks for
 * the columns it needs. Whole rows (summary, notes on how you met, …) take
 * several times as long to load.
 */
const byName = new Intl.Collator();

const nameColumns = {
  id: people.id,
  firstName: people.firstName,
  lastName: people.lastName,
  nickname: people.nickname,
};

export interface DuePerson {
  id: string;
  name: string;
  firstName: string;
  circle: { id: string; name: string; color: string } | null;
  cadence: number;
  lastTouchAt: Date | null;
  health: TouchHealth;
  /** Negative when overdue. */
  dueInDays: number;
  starred: boolean;
  openPoints: number;
}

/**
 * Everyone with a cadence who is due (or, with `soon`, nearly due; with
 * `withinDays`, due in that many days, snoozed or not), most overdue first.
 */
export function duePeople(
  db: Database,
  now: Date,
  opts: { soon?: boolean; withinDays?: number } = {},
): DuePerson[] {
  const rows = db
    .select({
      p: {
        ...nameColumns,
        cadenceDays: people.cadenceDays,
        createdAt: people.createdAt,
        lastTouchAt: people.lastTouchAt,
        snoozedUntil: people.snoozedUntil,
        starred: people.starred,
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
    .where(
      and(
        isNull(people.deletedAt),
        isNull(people.archivedAt),
        or(isNotNull(people.cadenceDays), isNotNull(circles.cadenceDays)),
      ),
    )
    .all();
  const out: DuePerson[] = [];
  for (const { p, c } of rows) {
    const cadence = effectiveCadence(p.cadenceDays, c?.cadenceDays);
    if (!cadence) continue;
    const h = touchHealth(p.lastTouchAt ?? p.createdAt, cadence, now, p.snoozedUntil);
    const within = opts.withinDays !== undefined && (h.dueInDays ?? 0) <= opts.withinDays;
    if (h.health === 'due' || (opts.soon && h.health === 'soon') || within) {
      out.push({
        id: p.id,
        name: fullName(p),
        firstName: p.nickname || p.firstName,
        circle: c ? { id: c.id, name: c.name, color: c.color } : null,
        cadence,
        lastTouchAt: p.lastTouchAt,
        health: h.health,
        dueInDays: h.dueInDays ?? 0,
        starred: p.starred,
        openPoints: 0,
      });
    }
  }
  if (out.length) {
    // Grouped over all open points rather than `in (…every due id…)`, which
    // grows past SQLite's variable limit with a big address book.
    const counts = new Map(
      db
        .select({ personId: talkingPoints.personId, n: count() })
        .from(talkingPoints)
        .where(isNull(talkingPoints.doneAt))
        .groupBy(talkingPoints.personId)
        .all()
        .map((r) => [r.personId, r.n] as const),
    );
    for (const p of out) p.openPoints = counts.get(p.id) ?? 0;
  }
  // Overdue first, then by how overdue relative to the cadence, stars breaking ties.
  return out.sort(
    (a, b) =>
      a.dueInDays / a.cadence - b.dueInDays / b.cadence ||
      Number(b.starred) - Number(a.starred) ||
      byName.compare(a.name, b.name),
  );
}

export interface DueReminder {
  id: string;
  title: string;
  dueOn: string;
  repeat: string;
  /** The day it shows up: its due day, or the end of a snooze. */
  showOn: string;
  /** Days late (0 = today). */
  lateBy: number;
  person: { id: string; name: string } | null;
}

/** Open reminders due by `today` (snoozed ones once their snooze ends), oldest first. */
export function dueReminders(db: Database, today: string, aheadDays = 0): DueReminder[] {
  const rows = db
    .select({
      r: {
        id: reminders.id,
        title: reminders.title,
        dueOn: reminders.dueOn,
        repeat: reminders.repeat,
        snoozedUntil: reminders.snoozedUntil,
      },
      p: { ...nameColumns, deletedAt: people.deletedAt },
    })
    .from(reminders)
    .leftJoin(people, eq(people.id, reminders.personId))
    .where(
      and(
        isNull(reminders.doneAt),
        isNull(reminders.deletedAt),
        // A snooze only ever shows it later than its due day.
        lte(reminders.dueOn, addDays(today, aheadDays)),
      ),
    )
    .orderBy(asc(reminders.dueOn))
    .all();
  const out: DueReminder[] = [];
  for (const { r, p } of rows) {
    if (p?.deletedAt) continue;
    const showOn = r.snoozedUntil && r.snoozedUntil > r.dueOn ? r.snoozedUntil : r.dueOn;
    const lateBy = daysBetween(showOn, today);
    if (lateBy < -aheadDays) continue;
    out.push({
      id: r.id,
      title: r.title,
      dueOn: r.dueOn,
      repeat: r.repeat,
      showOn,
      lateBy: daysBetween(r.dueOn, today),
      person: p ? { id: p.id, name: fullName(p) } : null,
    });
  }
  return out;
}

export interface UpcomingDate {
  id: string;
  kind: 'birthday' | 'anniversary' | 'other';
  label: string | null;
  month: number;
  day: number;
  year: number | null;
  daysAway: number;
  nextYear: number;
  /** Inside the window its "remind me" setting asked for. */
  remind: boolean;
  /** Its "remind me N days before" setting, if any. */
  remindDaysBefore: number | null;
  person: { id: string; name: string; firstName: string };
}

/**
 * Narrows yearly dates to those that could fall in the next `days` days, so
 * SQLite skips the rest of the year. Keeps a few too many on purpose: dates
 * with a longer reminder of their own, and the 29th to 31st, which move to the
 * month's last day when it's shorter. `nextOccurrence` has the final say.
 */
function maybeWithin(today: string, days: number) {
  if (days >= 330) return undefined;
  const md = (day: string) => Number(day.slice(5, 7)) * 100 + Number(day.slice(8, 10));
  const from = md(today);
  const to = md(addDays(today, days));
  const key = sql`(${importantDates.month} * 100 + ${importantDates.day})`;
  return or(
    from <= to
      ? sql`${key} between ${from} and ${to}`
      : sql`(${key} >= ${from} or ${key} <= ${to})`,
    gt(importantDates.day, 28),
    gt(importantDates.remindDaysBefore, days),
  );
}

/** Birthdays and other yearly dates in the next `days` days (or their reminder window). */
export function upcomingDates(db: Database, today: string, days = 14): UpcomingDate[] {
  const rows = db
    .select({ d: importantDates, p: nameColumns })
    .from(importantDates)
    .innerJoin(people, eq(people.id, importantDates.personId))
    .where(and(isNull(people.deletedAt), isNull(people.archivedAt), maybeWithin(today, days)))
    .all();
  const out: UpcomingDate[] = [];
  for (const { d, p } of rows) {
    const next = nextOccurrence(d.month, d.day, today);
    const window = Math.max(days, d.remindDaysBefore ?? 0);
    if (next.daysAway > window) continue;
    out.push({
      id: d.id,
      kind: d.kind as UpcomingDate['kind'],
      label: d.label,
      month: d.month,
      day: d.day,
      year: d.year,
      daysAway: next.daysAway,
      nextYear: next.year,
      remind: d.remindDaysBefore !== null && next.daysAway <= d.remindDaysBefore,
      remindDaysBefore: d.remindDaysBefore,
      person: { id: p.id, name: fullName(p), firstName: p.nickname || p.firstName },
    });
  }
  return out.sort((a, b) => a.daysAway - b.daysAway);
}

export type RecentItem =
  | {
      type: 'touch';
      id: string;
      at: Date;
      kind: string;
      body: string | null;
      people: { id: string; name: string }[];
    }
  | {
      type: 'note';
      id: string;
      at: Date;
      body: string;
      person: { id: string; name: string } | null;
    };

/** Touches and notes from the last `days` days, newest first. */
export function recentActivity(db: Database, now: Date, days = 7, limit = 10): RecentItem[] {
  const since = new Date(now.getTime() - days * 864e5);
  const t = db
    .select()
    .from(touches)
    .where(and(isNull(touches.deletedAt), gte(touches.occurredAt, since)))
    .orderBy(desc(touches.occurredAt))
    .limit(limit)
    .all();
  const who = new Map<string, { id: string; name: string }[]>();
  if (t.length) {
    for (const r of db
      .select({ touchId: touchPeople.touchId, p: people })
      .from(touchPeople)
      .innerJoin(people, eq(people.id, touchPeople.personId))
      .where(
        inArray(
          touchPeople.touchId,
          t.map((x) => x.id),
        ),
      )
      .all()) {
      const list = who.get(r.touchId) ?? [];
      list.push({ id: r.p.id, name: fullName(r.p) });
      who.set(r.touchId, list);
    }
  }
  const n = db
    .select({ n: notes, p: people })
    .from(notes)
    .leftJoin(people, eq(people.id, notes.personId))
    .where(and(isNull(notes.deletedAt), gte(notes.createdAt, since)))
    .orderBy(desc(notes.createdAt))
    .limit(limit)
    .all();
  const items: RecentItem[] = [
    ...t.map((x): RecentItem => ({
      type: 'touch',
      id: x.id,
      at: x.occurredAt,
      kind: x.kind,
      body: x.body,
      people: who.get(x.id) ?? [],
    })),
    ...n.map(({ n: x, p }): RecentItem => ({
      type: 'note',
      id: x.id,
      at: x.createdAt,
      body: x.body,
      person: p ? { id: p.id, name: fullName(p) } : null,
    })),
  ];
  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}

export interface ReviewCard extends DuePerson {
  points: { id: string; body: string }[];
  lastTouch: { kind: string; at: Date; body: string | null } | null;
  lastNote: string | null;
  phone: string | null;
  email: string | null;
}

/** The weekly review queue: everyone due or nearly due, with what you need to reach out. */
/** How many people one weekly review walks through, most overdue first. */
export const REVIEW_BATCH = 50;

/**
 * The people for this week's review: the most overdue `REVIEW_BATCH`, and
 * how many more are waiting. A long backlog (say, right after importing a
 * whole address book into circles) is worked down a batch at a time.
 */
export function reviewQueue(db: Database, now: Date): { queue: ReviewCard[]; more: number } {
  const all = duePeople(db, now, { soon: true });
  const due = all.slice(0, REVIEW_BATCH);
  const queue = due.map((p): ReviewCard => {
    const points = db
      .select({ id: talkingPoints.id, body: talkingPoints.body })
      .from(talkingPoints)
      .where(and(eq(talkingPoints.personId, p.id), isNull(talkingPoints.doneAt)))
      .orderBy(asc(talkingPoints.createdAt))
      .all();
    const last = db
      .select({ kind: touches.kind, at: touches.occurredAt, body: touches.body })
      .from(touches)
      .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
      .where(and(eq(touchPeople.personId, p.id), isNull(touches.deletedAt)))
      .orderBy(desc(touches.occurredAt))
      .limit(1)
      .get();
    const note = db
      .select({ body: notes.body })
      .from(notes)
      .where(and(eq(notes.personId, p.id), isNull(notes.deletedAt)))
      .orderBy(desc(notes.createdAt))
      .limit(1)
      .get();
    const contacts = db
      .select()
      .from(contactMethods)
      .where(eq(contactMethods.personId, p.id))
      .orderBy(desc(contactMethods.isPrimary))
      .all();
    return {
      ...p,
      points,
      lastTouch: last ?? null,
      lastNote: note?.body ?? null,
      phone: contacts.find((c) => c.kind === 'phone')?.value ?? null,
      email: contacts.find((c) => c.kind === 'email')?.value ?? null,
    };
  });
  return { queue, more: all.length - due.length };
}

/** Is a weekly review due? (Never done, or the last one finished 7+ days ago.) */
export function reviewStatus(db: Database, now: Date) {
  const last = lastReviewFinished(db);
  const daysSince = last ? Math.floor((now.getTime() - last.getTime()) / 864e5) : null;
  return { last, daysSince, due: daysSince === null || daysSince >= 7 };
}
