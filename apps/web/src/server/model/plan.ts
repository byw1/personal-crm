/**
 * The Sunday plan ("chief of staff"): who to reach this week, on which day,
 * with a drafted text for each, and one group dinner. You look it over on
 * one screen (/plan), untick or edit anything, and approve it.
 *
 * Approving changes nothing outside the CRM. It saves each text as a draft
 * for its day (it shows up on the send screen that day, still waiting for
 * your Send), quiets each person until their day so Today isn't crowded, and
 * adds the dinner as a reminder.
 */
import {
  and,
  eq,
  getSetting,
  inArray,
  isNull,
  outbox,
  people,
  setSetting,
  type Database,
} from '@crm/db';
import {
  addDays,
  daysBetween,
  dinnerInvite,
  draftText,
  fullName,
  parseTime,
  pickDinner,
  planWeekKey,
  planWindow,
  spreadWeek,
  weekday,
  type PlanCandidate,
} from '@crm/core/shared';
import * as m from './mutations';
import { saveDraft, textHandleFor } from './outbox';
import { duePeople, upcomingDates } from './today';

// ─── Settings ────────────────────────────────────────────────────────────────

export interface PlanSettings {
  /** Nudge to plan the week (a notification). */
  enabled: boolean;
  /** 0 = Sunday … 6 = Saturday. */
  day: number;
  time: string;
  /** At most this many check-ins a day. */
  perDay: number;
}

export const PLAN_SETTINGS_KEY = 'plan.settings';
export const PLAN_KEY = 'plan.week';

export function planSettings(db: Database): PlanSettings {
  const r = (getSetting<Partial<PlanSettings>>(db, PLAN_SETTINGS_KEY) ??
    {}) as Partial<PlanSettings>;
  const day = Number(r.day);
  const per = Number(r.perDay);
  return {
    enabled: r.enabled !== false,
    day: Number.isInteger(day) && day >= 0 && day <= 6 ? day : 0,
    time: typeof r.time === 'string' && parseTime(r.time) !== null ? r.time : '17:00',
    perDay: Number.isInteger(per) && per >= 1 && per <= 10 ? per : 3,
  };
}

export function savePlanSettings(db: Database, s: Partial<PlanSettings>): PlanSettings {
  setSetting(db, PLAN_SETTINGS_KEY, { ...planSettings(db), ...s });
  return planSettings(db);
}

// ─── The plan ────────────────────────────────────────────────────────────────

export interface PlanItem {
  personId: string;
  name: string;
  firstName: string;
  day: string;
  reason: string;
  body: string;
  /** Their number; without one the text can't be sent (you can still call). */
  to: string | null;
  include: boolean;
}

export interface PlanDinner {
  day: string;
  label: string;
  people: { personId: string; name: string; firstName: string }[];
  invite: string;
  include: boolean;
}

export interface WeekPlan {
  weekKey: string;
  days: string[];
  generatedAt: string;
  approvedAt: string | null;
  /** One or two sentences on the week. */
  focus: string;
  items: PlanItem[];
  dinner: PlanDinner | null;
  /** Due people left for next week (over the per-day cap). */
  overflow: number;
  /** Claude wrote the texts and the focus line. */
  ai: boolean;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const dayName = (day: string) => DAY_NAMES[weekday(day)]!;

function overdueText(days: number): string {
  if (days <= 0) return 'Due this week';
  if (days < 14) return `${days} days overdue`;
  if (days < 60) return `${Math.round(days / 7)} weeks overdue`;
  return `${Math.round(days / 30)} months overdue`;
}

/** Who's due in the window, birthdays on their day, spread a few a day. */
export function buildPlan(db: Database, now: Date, today: string): WeekPlan {
  const settings = planSettings(db);
  const days = planWindow(today);
  const last = days.at(-1)!;
  // Everyone due by the window's last day, so this week's newly due count too.
  const end = new Date(now.getTime() + daysBetween(today, last) * 864e5);
  const due = duePeople(db, end, { soon: false });
  const rows = due.length
    ? db
        .select({ id: people.id, city: people.city })
        .from(people)
        .where(isNull(people.deletedAt))
        .all()
    : [];
  const city = new Map(rows.map((r) => [r.id, r.city?.trim() || null]));

  const cands: PlanCandidate[] = [];
  for (const d of upcomingDates(db, today, days.length)) {
    const day = addDays(today, d.daysAway);
    if (d.kind !== 'birthday' || !days.includes(day)) continue;
    cands.push({
      personId: d.person.id,
      name: d.person.name,
      firstName: d.person.firstName,
      urgency: -1000,
      fixedDay: day,
      reason: `Birthday ${dayName(day)}`,
    });
  }
  const daysSinceDue = (p: (typeof due)[number]) =>
    // dueInDays is measured at the window's end; turn it back into "today".
    -p.dueInDays - daysBetween(today, last);
  for (const p of due) {
    cands.push({
      personId: p.id,
      name: p.name,
      firstName: p.firstName,
      urgency: p.dueInDays / p.cadence - (p.starred ? 0.25 : 0),
      reason: overdueText(daysSinceDue(p)),
      group: null,
    });
  }
  const { items, overflow } = spreadWeek(cands, days, settings.perDay);

  // A dinner: three or four overdue people in one city, else one circle.
  const overdue = cands.filter((c) => !c.fixedDay);
  const byCity = overdue.map((c) => {
    const where = city.get(c.personId);
    return { ...c, group: where ? { key: `city:${where.toLowerCase()}`, label: where } : null };
  });
  const byCircle = overdue.map((c) => {
    const p = due.find((x) => x.id === c.personId);
    return {
      ...c,
      group: p?.circle ? { key: `circle:${p.circle.id}`, label: p.circle.name } : null,
    };
  });
  const pick = pickDinner(byCity, days) ?? pickDinner(byCircle, days);
  let dinner: PlanDinner | null = null;
  if (pick) {
    dinner = {
      ...pick,
      invite: dinnerInvite(
        pick.people.map((p) => p.firstName),
        dayName(pick.day),
      ),
      include: true,
    };
  }

  const planItems: PlanItem[] = items.map((it) => ({
    personId: it.personId,
    name: it.name,
    firstName: it.firstName,
    day: it.day,
    reason: it.reason,
    body: draftText({
      firstName: it.firstName,
      seed: `${it.personId}:${it.day}`,
      birthday: it.reason.startsWith('Birthday'),
    }),
    to: textHandleFor(db, it.personId),
    include: true,
  }));

  const n = planItems.length;
  const bdays = planItems.filter((i) => i.reason.startsWith('Birthday')).length;
  const focus = n
    ? [
        `${n} ${n === 1 ? 'person' : 'people'} this week, about ${Math.ceil(n / days.length)} a day`,
        bdays ? `${bdays} birthday${bdays === 1 ? '' : 's'}` : null,
        dinner ? `one dinner with ${dinner.people.length} ${dinner.label} friends` : null,
      ]
        .filter(Boolean)
        .join(', ') + '.'
    : 'Nobody is due this week. Enjoy it.';

  return {
    weekKey: planWeekKey(today),
    days,
    generatedAt: now.toISOString(),
    approvedAt: null,
    focus,
    items: planItems,
    dinner,
    overflow: overflow.length,
    ai: false,
  };
}

/** The saved plan for this week, if one was made. */
export function savedPlan(db: Database, today: string): WeekPlan | null {
  const p = getSetting<WeekPlan>(db, PLAN_KEY);
  return p && p.weekKey === planWeekKey(today) ? p : null;
}

export function savePlan(db: Database, plan: WeekPlan): void {
  setSetting(db, PLAN_KEY, plan);
}

/**
 * Check a plan sent back from the browser: only days in the window, only
 * people who exist, text trimmed. Unknown fields are dropped.
 */
export function checkedPlan(db: Database, raw: WeekPlan, today: string): WeekPlan {
  const days = planWindow(today);
  const ids = [
    ...(raw.items ?? []).map((i) => String(i.personId)),
    ...(raw.dinner?.people ?? []).map((p) => String(p.personId)),
  ].slice(0, 400);
  const live = new Map(
    (ids.length
      ? db
          .select()
          .from(people)
          .where(and(inArray(people.id, ids), isNull(people.deletedAt)))
          .all()
      : []
    ).map((p) => [p.id, p]),
  );
  const items: PlanItem[] = [];
  for (const i of raw.items ?? []) {
    const p = live.get(String(i.personId));
    if (!p || !days.includes(String(i.day))) continue;
    if (items.some((x) => x.personId === p.id)) continue;
    items.push({
      personId: p.id,
      name: fullName(p),
      firstName: p.nickname || p.firstName,
      day: String(i.day),
      reason: String(i.reason ?? '').slice(0, 80),
      body: String(i.body ?? '')
        .trim()
        .slice(0, 2000),
      to: textHandleFor(db, p.id),
      include: i.include !== false,
    });
  }
  let dinner: PlanDinner | null = null;
  if (raw.dinner && days.includes(String(raw.dinner.day))) {
    const ppl = (raw.dinner.people ?? [])
      .map((x) => live.get(String(x.personId)))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((p) => ({ personId: p.id, name: fullName(p), firstName: p.nickname || p.firstName }));
    if (ppl.length >= 2) {
      dinner = {
        day: String(raw.dinner.day),
        label: String(raw.dinner.label ?? '').slice(0, 80),
        people: ppl.slice(0, 8),
        invite: String(raw.dinner.invite ?? '')
          .trim()
          .slice(0, 2000),
        include: raw.dinner.include !== false,
      };
    }
  }
  return {
    weekKey: planWeekKey(today),
    days,
    generatedAt: String(raw.generatedAt ?? new Date().toISOString()),
    approvedAt: null,
    focus: String(raw.focus ?? '').slice(0, 600),
    items,
    dinner,
    overflow: Number(raw.overflow) || 0,
    ai: raw.ai === true,
  };
}

/**
 * Approve: drafts for each ticked text (on its day), people quieted until
 * their day, and the dinner as a reminder. Running it again replaces this
 * week's earlier plan drafts rather than adding more.
 */
export function approvePlan(
  db: Database,
  plan: WeekPlan,
  today: string,
  now = new Date(),
): { drafts: number; dinner: boolean } {
  const result = db.transaction((tx) => {
    const t = tx as unknown as Database;
    // Drop this window's earlier plan drafts that were never sent.
    t.update(outbox)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(outbox.status, 'draft'),
          eq(outbox.source, 'plan'),
          inArray(outbox.planDay, plan.days),
        ),
      )
      .run();
    let drafts = 0;
    for (const it of plan.items) {
      if (!it.include) continue;
      if (it.body.trim()) {
        saveDraft(t, { personId: it.personId, body: it.body, planDay: it.day, source: 'plan' });
        drafts++;
      }
      // Quiet until their day, so Today shows them on the day you planned.
      if (it.day > today) m.snoozePerson(t, it.personId, it.day);
    }
    let dinner = false;
    if (plan.dinner?.include && plan.dinner.people.length) {
      m.addReminder(t, {
        title: `Invite to dinner ${dayName(plan.dinner.day)}: ${plan.dinner.people.map((p) => p.firstName).join(', ')}`,
        dueOn: addDays(plan.dinner.day, -2) >= today ? addDays(plan.dinner.day, -2) : today,
        personId: plan.dinner.people[0]!.personId,
      });
      dinner = true;
    }
    return { drafts, dinner };
  });
  // Settings are written outside the transaction (they use the raw client).
  savePlan(db, { ...plan, approvedAt: now.toISOString() });
  return result;
}

/** Is it time to nudge about the plan? (Its day, past its time, not approved yet.) */
export function planNudgeDue(db: Database, local: { day: string; minutes: number }): boolean {
  const s = planSettings(db);
  if (!s.enabled || weekday(local.day) !== s.day) return false;
  if (local.minutes < parseTime(s.time)!) return false;
  return !savedPlan(db, local.day)?.approvedAt;
}
