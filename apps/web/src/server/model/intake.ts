/**
 * Event mode and follow-up sequences.
 *
 * - An event (a conference, a meetup) is a name and a day. While one is on,
 *   people added through Event mode are tagged with its name, get "Met at …"
 *   as how you met, and (if the event says so) a follow-up sequence.
 * - A follow-up sequence is three ordinary reminders (thank-you tomorrow,
 *   check-in in 3 weeks, coffee in 2 months). They show on Today like any
 *   reminder; the Follow-ups page adds a ready draft for each. Nothing is ever
 *   sent from here: you copy or open the draft and tap send yourself.
 *
 * Both live in `app_settings` (no migration): `intake.events` holds the
 * events, `intake.followups` maps each sequence reminder to its person and step.
 */
import {
  and,
  appSettings,
  contactMethods,
  eq,
  inArray,
  isNull,
  people,
  reminders,
  sql,
  tags,
  type Database,
} from '@crm/db';
import {
  daysBetween,
  followUpDraft,
  followUpPlan,
  followUpStep,
  fullName,
  type FollowUpStepId,
} from '@crm/core/shared';
import * as m from './mutations';

export const EVENTS_KEY = 'intake.events';
export const FOLLOWUPS_KEY = 'intake.followups';

export interface IntakeEvent {
  id: string;
  name: string;
  /** YYYY-MM-DD */
  startedOn: string;
  /** ISO time it was ended, or null while it's on. */
  endedAt: string | null;
  /** Start a follow-up sequence for each person added. */
  followUps: boolean;
  personIds: string[];
}

interface StepRecord {
  personId: string;
  step: FollowUpStepId;
  eventId: string | null;
}

type StepMap = Record<string, StepRecord>;

const MAX_EVENTS = 200;

// Settings through Drizzle (not getSetting/setSetting, which need the raw
// connection), so they work inside a transaction too.
function getSetting<T>(db: Database, key: string): T | undefined {
  const row = db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  return (row?.value ?? undefined) as T | undefined;
}

function setSetting(db: Database, key: string, value: unknown): void {
  db.insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
    .run();
}

function readEvents(db: Database): IntakeEvent[] {
  const v = getSetting<IntakeEvent[]>(db, EVENTS_KEY);
  return Array.isArray(v) ? v : [];
}

function readSteps(db: Database): StepMap {
  const v = getSetting<StepMap>(db, FOLLOWUPS_KEY);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function tx<T>(db: Database, fn: (t: Database) => T): T {
  return db.transaction((t) => fn(t as unknown as Database));
}

// ─── Events ───────────────────────────────────────────────────────────────────

/** Newest first. */
export function listEvents(db: Database): IntakeEvent[] {
  return readEvents(db)
    .slice()
    .sort((a, b) => (a.startedOn < b.startedOn ? 1 : a.startedOn > b.startedOn ? -1 : 0));
}

export function getEvent(db: Database, id: string): IntakeEvent | null {
  return readEvents(db).find((e) => e.id === id) ?? null;
}

export function activeEvent(db: Database): IntakeEvent | null {
  return readEvents(db).find((e) => !e.endedAt) ?? null;
}

/** Start an event (ending any other one that is still on). */
export function startEvent(
  db: Database,
  input: { name: string; today: string; followUps?: boolean },
): IntakeEvent {
  const name = input.name.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!name) throw new m.InputError('Give the event a name, like “Config 2026”.');
  return tx(db, (t) => {
    const now = new Date().toISOString();
    const events = readEvents(t).map((e) => (e.endedAt ? e : { ...e, endedAt: now }));
    const ev: IntakeEvent = {
      id: `evt_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`,
      name,
      startedOn: input.today,
      endedAt: null,
      followUps: input.followUps ?? true,
      personIds: [],
    };
    events.push(ev);
    setSetting(t, EVENTS_KEY, events.slice(-MAX_EVENTS));
    return ev;
  });
}

export function endEvent(db: Database, id: string): void {
  tx(db, (t) => {
    const events = readEvents(t).map((e) =>
      e.id === id && !e.endedAt ? { ...e, endedAt: new Date().toISOString() } : e,
    );
    setSetting(t, EVENTS_KEY, events);
  });
}

/** Put an ended event back on (e.g. day two of a conference). */
export function resumeEvent(db: Database, id: string): void {
  tx(db, (t) => {
    const now = new Date().toISOString();
    const events = readEvents(t).map((e) =>
      e.id === id ? { ...e, endedAt: null } : e.endedAt ? e : { ...e, endedAt: now },
    );
    setSetting(t, EVENTS_KEY, events);
  });
}

export interface EventPersonInput {
  firstName: string;
  lastName?: string | null;
  company?: string | null;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  link?: string | null;
  /** The few words to remember them by. Becomes a note. */
  words?: string | null;
}

/** Add someone met at this event: tagged, "Met at …", and followed up if the event says so. */
export function addEventPerson(
  db: Database,
  eventId: string,
  input: EventPersonInput,
  today: string,
): { id: string; followUps: number } {
  return tx(db, (t) => {
    const ev = readEvents(t).find((e) => e.id === eventId);
    if (!ev) throw new m.InputError('That event isn’t there any more.');
    const id = m.createPerson(t, {
      firstName: input.firstName,
      lastName: input.lastName,
      company: input.company,
      title: input.title,
      email: input.email,
      phone: input.phone,
      link: input.link,
      howWeMet: `Met at ${ev.name}`,
      note: input.words?.trim() ? input.words : null,
      source: 'event',
    });
    m.updatePerson(t, id, { metOn: today });
    m.addPersonTags(t, [id], [ev.name]);
    setSetting(
      t,
      EVENTS_KEY,
      readEvents(t).map((e) => (e.id === ev.id ? { ...e, personIds: [...e.personIds, id] } : e)),
    );
    const followUps = ev.followUps ? startFollowUps(t, id, today, ev.id) : 0;
    return { id, followUps };
  });
}

export interface EventPersonRow {
  id: string;
  name: string;
  firstName: string;
  howWeMet: string | null;
}

/** The people added at an event that are still around, newest first. */
export function eventPeople(db: Database, ev: IntakeEvent): EventPersonRow[] {
  if (ev.personIds.length === 0) return [];
  const rows = db
    .select()
    .from(people)
    .where(and(inArray(people.id, ev.personIds), isNull(people.deletedAt)))
    .all();
  const order = new Map(ev.personIds.map((id, i) => [id, i]));
  return rows
    .sort((a, b) => (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0))
    .map((p) => ({ id: p.id, name: fullName(p), firstName: p.firstName, howWeMet: p.howWeMet }));
}

/** The id of the tag people from this event wear, for a People link. */
export function eventTagId(db: Database, ev: IntakeEvent): string | null {
  return (
    db
      .select({ id: tags.id })
      .from(tags)
      .where(sql`${tags.name} = ${ev.name} collate nocase`)
      .get()?.id ?? null
  );
}

// ─── Follow-up sequences ──────────────────────────────────────────────────────

/** Open sequence reminders for this person. */
function openSteps(db: Database, personId: string, steps = readSteps(db)): string[] {
  const ids = Object.entries(steps)
    .filter(([, s]) => s.personId === personId)
    .map(([id]) => id);
  if (ids.length === 0) return [];
  return db
    .select({ id: reminders.id })
    .from(reminders)
    .where(and(inArray(reminders.id, ids), isNull(reminders.doneAt), isNull(reminders.deletedAt)))
    .all()
    .map((r) => r.id);
}

export function hasFollowUps(db: Database, personId: string): boolean {
  return openSteps(db, personId).length > 0;
}

/**
 * Schedule the thank-you / check-in / coffee reminders for someone, counted
 * from the day you met. Does nothing if they already have a sequence going.
 * Returns how many reminders it added.
 */
export function startFollowUps(
  db: Database,
  personId: string,
  metOn: string,
  eventId: string | null = null,
): number {
  return tx(db, (t) => {
    const p = t.select().from(people).where(eq(people.id, personId)).get();
    if (!p || p.deletedAt) throw new m.InputError('That person isn’t there any more.');
    const steps = readSteps(t);
    if (openSteps(t, personId, steps).length > 0) return 0;
    const name = p.nickname || p.firstName;
    for (const plan of followUpPlan(metOn, name)) {
      const id = m.addReminder(t, { personId, title: plan.title, dueOn: plan.dueOn });
      steps[id] = { personId, step: plan.step, eventId };
    }
    setSetting(t, FOLLOWUPS_KEY, pruneSteps(t, steps));
    return 3;
  });
}

/** Drop the open reminders of someone's sequence (e.g. you're already in touch). */
export function stopFollowUps(db: Database, personId: string): number {
  return tx(db, (t) => {
    const open = openSteps(t, personId);
    for (const id of open) m.deleteReminder(t, id);
    return open.length;
  });
}

/** Forget step records whose reminder is gone, so the setting doesn't grow forever. */
function pruneSteps(db: Database, steps: StepMap): StepMap {
  const ids = Object.keys(steps);
  if (ids.length < 300) return steps;
  const live = new Set(
    db
      .select({ id: reminders.id })
      .from(reminders)
      .where(and(inArray(reminders.id, ids), isNull(reminders.deletedAt)))
      .all()
      .map((r) => r.id),
  );
  return Object.fromEntries(Object.entries(steps).filter(([id]) => live.has(id)));
}

export interface FollowUpItem {
  reminderId: string;
  step: FollowUpStepId;
  stepLabel: string;
  title: string;
  dueOn: string;
  /** Days late; negative means coming up. */
  lateBy: number;
  person: { id: string; name: string; firstName: string };
  phone: string | null;
  email: string | null;
  event: { id: string; name: string } | null;
  /** A ready template draft. */
  draft: string;
}

/**
 * Open follow-up steps due by `today` (or within `aheadDays`), oldest first.
 * Optionally only those from one event.
 */
export function followUpQueue(
  db: Database,
  today: string,
  opts: { aheadDays?: number; eventId?: string | null } = {},
): FollowUpItem[] {
  const steps = readSteps(db);
  const ids = Object.keys(steps);
  if (ids.length === 0) return [];
  const rows = db
    .select({ r: reminders, p: people })
    .from(reminders)
    .innerJoin(people, eq(people.id, reminders.personId))
    .where(
      and(
        inArray(reminders.id, ids),
        isNull(reminders.doneAt),
        isNull(reminders.deletedAt),
        isNull(people.deletedAt),
      ),
    )
    .all();
  const events = new Map(readEvents(db).map((e) => [e.id, e]));
  const personIds = [...new Set(rows.map((r) => r.p.id))];
  const contacts = personIds.length
    ? db
        .select()
        .from(contactMethods)
        .where(inArray(contactMethods.personId, personIds))
        .all()
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sort - b.sort)
    : [];
  const first = (personId: string, kind: 'phone' | 'email') =>
    contacts.find((c) => c.personId === personId && c.kind === kind)?.value ?? null;

  const out: FollowUpItem[] = [];
  for (const { r, p } of rows) {
    const s = steps[r.id]!;
    if (opts.eventId && s.eventId !== opts.eventId) continue;
    const showOn = r.snoozedUntil && r.snoozedUntil > r.dueOn ? r.snoozedUntil : r.dueOn;
    const lateBy = daysBetween(showOn, today);
    if (lateBy < -(opts.aheadDays ?? 0)) continue;
    const ev = s.eventId ? (events.get(s.eventId) ?? null) : null;
    const firstName = p.nickname || p.firstName;
    out.push({
      reminderId: r.id,
      step: s.step,
      stepLabel: followUpStep(s.step)?.label ?? 'Follow-up',
      title: r.title,
      dueOn: showOn,
      lateBy,
      person: { id: p.id, name: fullName(p), firstName },
      phone: first(p.id, 'phone'),
      email: first(p.id, 'email'),
      event: ev ? { id: ev.id, name: ev.name } : null,
      draft: followUpDraft(s.step, { firstName, event: ev?.name }),
    });
  }
  return out.sort((a, b) => b.lateBy - a.lateBy || a.person.name.localeCompare(b.person.name));
}

/** Which step a reminder is, if it belongs to a sequence. */
export function stepOf(db: Database, reminderId: string): StepRecord | null {
  return readSteps(db)[reminderId] ?? null;
}

/**
 * Mark a step done. With `sent`, it also logs a touch (a text or an email,
 * with the message you sent) so their last-contact date moves.
 */
export function completeFollowUp(
  db: Database,
  reminderId: string,
  today: string,
  sent: { kind: 'text' | 'email'; body: string } | null,
): { touchId: string | null } {
  return tx(db, (t) => {
    const s = stepOf(t, reminderId);
    if (!s) throw new m.InputError('That follow-up isn’t there any more.');
    const touchId = sent
      ? m.logTouch(t, { personIds: [s.personId], kind: sent.kind, body: sent.body.slice(0, 4000) })
      : null;
    m.completeReminder(t, reminderId, today);
    return { touchId };
  });
}
