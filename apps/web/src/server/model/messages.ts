/**
 * Messages and calls from the Mac app (docs/messages-and-calls.md).
 *
 * The Mac app reads Messages and the call history on the Mac (with Full Disk
 * Access) and posts what it found to `/api/local/comms/sync`. Nothing leaves
 * the Mac: the server runs on the same machine. This file:
 *
 * - keeps per-day counts per phone or email (`comm_days`), for circle
 *   suggestions;
 * - logs a "Texted" touch for each day you sent someone a message, and a
 *   "Called" touch for each call that connected (from the day the feature
 *   was turned on, minus 30 days, so the first sync doesn't fill a year of
 *   timelines);
 * - keeps who wrote last in each one-to-one conversation (`comm_threads`),
 *   for "Waiting on you";
 * - turns messages you send yourself into capture suggestions on
 *   /suggestions ("Text your CRM").
 */
import { createHash } from 'node:crypto';
import {
  and,
  autoTouches,
  commDays,
  commThreads,
  contactMethods,
  eq,
  getSetting,
  gte,
  inArray,
  isNull,
  lte,
  people,
  setSetting,
  sql,
  syncSuggestions,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { fullName, phoneKey } from '@crm/core';
import { logTouch } from './mutations';

export const MESSAGES_SOURCE = 'messages';

/** One day of one channel with one phone or email, as the Mac counted it. */
export interface CommDayInput {
  handle: string;
  /** `YYYY-MM-DD` in the Mac's time zone. */
  day: string;
  channel: 'message' | 'call';
  inbound: number;
  outbound: number;
  seconds?: number;
  /** When you first wrote or called that day (ISO), for the touch's time. */
  firstOutAt?: string | null;
}

/** The latest exchange in a one-to-one conversation. */
export interface CommThreadInput {
  handle: string;
  lastInAt?: string | null;
  lastOutAt?: string | null;
  lastInKind?: 'message' | 'missed_call' | null;
  lastInPreview?: string | null;
}

export interface CallInput {
  /** The call's unique id in the call history. */
  id: string;
  handle: string;
  at: string;
  seconds: number;
  outgoing: boolean;
  answered: boolean;
  video?: boolean;
}

/** A message you sent yourself. */
export interface CaptureInput {
  /** The message's guid. */
  id: string;
  at: string;
  text: string;
}

export interface CommsPayload {
  days?: CommDayInput[];
  threads?: CommThreadInput[];
  calls?: CallInput[];
  captures?: CaptureInput[];
}

export interface CommsResult {
  days: number;
  threads: number;
  touches: number;
  captures: number;
}

export interface CommsRun {
  at: string;
  days: number;
  touches: number;
  captures: number;
}

const LAST_KEY = 'comms.last';
const SINCE_KEY = 'comms.touchSince';
/** How far back the first sync logs touches. */
export const TOUCH_BACKFILL_DAYS = 30;
/** Only answer for messages and calls from the last this-many days. */
export const WAITING_DAYS = 30;
const MAX_PREVIEW = 140;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ─── Handles ──────────────────────────────────────────────────────────────────

/**
 * A phone or email as Messages writes it ("+15125550100", "sam@x.com") to a
 * key that matches a person's contact details. Null for short codes and
 * anything else that can't be someone in the CRM.
 */
export function handleKey(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  if (v.includes('@')) return `email:${v.toLowerCase()}`;
  if (/[a-z]/i.test(v.replace(/^tel:/i, ''))) return null;
  const k = phoneKey(v);
  return k ? `phone:${k}` : null;
}

/** A phone or email on someone's page, as a handle key. */
export function methodKey(kind: string, value: string): string | null {
  if (kind === 'email') return value.includes('@') ? `email:${value.trim().toLowerCase()}` : null;
  const k = phoneKey(value);
  return k ? `phone:${k}` : null;
}

/** Every live person's phones and emails as handle keys. */
export function personByHandle(db: Database): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of db
    .select({ kind: contactMethods.kind, value: contactMethods.value, personId: people.id })
    .from(contactMethods)
    .innerJoin(people, eq(people.id, contactMethods.personId))
    .where(and(inArray(contactMethods.kind, ['email', 'phone']), isNull(people.deletedAt)))
    .all()) {
    const key = methodKey(r.kind, r.value);
    if (key && !out.has(key)) out.set(key, r.personId);
  }
  return out;
}

// ─── Small helpers ────────────────────────────────────────────────────────────

const int = (v: unknown) => (Number.isFinite(v) && (v as number) > 0 ? Math.round(v as number) : 0);

function when(v: string | null | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function preview(v: string | null | undefined): string | null {
  const line = (v ?? '')
    .replace(/￼/g, '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  return line.length > MAX_PREVIEW ? `${line.slice(0, MAX_PREVIEW - 1)}…` : line;
}

/** Local midnight to midnight for a `YYYY-MM-DD` (the server runs on the Mac, in its time zone). */
function dayBounds(day: string): [Date, Date] {
  const start = new Date(`${day}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return [start, new Date(end.getTime() - 1)];
}

function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The first day touches are logged for; set on the first sync. */
export function touchSince(db: Database, now = new Date()): string {
  const saved = getSetting<string>(db, SINCE_KEY);
  if (saved && DAY.test(saved)) return saved;
  const d = new Date(now);
  d.setDate(d.getDate() - TOUCH_BACKFILL_DAYS);
  const since = localDay(d);
  setSetting(db, SINCE_KEY, since);
  return since;
}

/** A touch you logged yourself of one of these kinds, for this person, in this window. */
function manualTouch(
  db: Database,
  personId: string,
  kinds: string[],
  from: Date,
  to: Date,
): boolean {
  return !!db
    .select({ id: touches.id })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .leftJoin(autoTouches, eq(autoTouches.touchId, touches.id))
    .where(
      and(
        eq(touchPeople.personId, personId),
        isNull(touches.deletedAt),
        isNull(autoTouches.key),
        inArray(touches.kind, kinds as ('text' | 'call' | 'video')[]),
        gte(touches.occurredAt, from),
        lte(touches.occurredAt, to),
      ),
    )
    .get();
}

function textBody(sent: number, received: number): string {
  const parts = [`${sent} sent`];
  if (received) parts.push(`${received} received`);
  return `From Messages: ${parts.join(', ')}.`;
}

function callBody(c: CallInput): string {
  const min = Math.max(1, Math.round(c.seconds / 60));
  const what = c.video ? 'FaceTime video' : 'Call';
  return `${what}, ${c.outgoing ? 'outgoing' : 'incoming'}, ${min} min.`;
}

// ─── Taking a sync ────────────────────────────────────────────────────────────

/**
 * Take what the Mac read. Safe to run twice with the same data: days are
 * replaced, threads only move forward, touches and captures are keyed.
 */
export function ingestComms(
  db: Database,
  input: CommsPayload,
  opts: { now?: Date } = {},
): CommsResult {
  const now = opts.now ?? new Date();
  const since = touchSince(db, now);
  const result: CommsResult = { days: 0, threads: 0, touches: 0, captures: 0 };
  const owners = personByHandle(db);

  db.transaction((tx) => {
    const t = tx as unknown as Database;

    // Days: replace the counts, then log a touch for each day you wrote.
    const perPersonDay = new Map<
      string,
      { personId: string; day: string; sent: number; received: number; first: Date | null }
    >();
    // One phone can be written two ways ("+1512…", "512…"): add those up first.
    const merged = new Map<
      string,
      {
        handle: string;
        day: string;
        channel: 'message' | 'call';
        row: { inbound: number; outbound: number; seconds: number };
        firstOutAt: string | null;
      }
    >();
    for (const d of input.days ?? []) {
      const handle = handleKey(d?.handle);
      if (!handle || typeof d.day !== 'string' || !DAY.test(d.day)) continue;
      if (d.channel !== 'message' && d.channel !== 'call') continue;
      const k = `${handle}|${d.day}|${d.channel}`;
      const m = merged.get(k) ?? {
        handle,
        day: d.day,
        channel: d.channel,
        row: { inbound: 0, outbound: 0, seconds: 0 },
        firstOutAt: null,
      };
      m.row.inbound += int(d.inbound);
      m.row.outbound += int(d.outbound);
      m.row.seconds += int(d.seconds);
      const f = when(d.firstOutAt);
      if (f && (!m.firstOutAt || f < new Date(m.firstOutAt))) m.firstOutAt = f.toISOString();
      merged.set(k, m);
    }
    for (const d of merged.values()) {
      const { handle, row } = d;
      t.insert(commDays)
        .values({ handle, day: d.day, channel: d.channel, ...row })
        .onConflictDoUpdate({
          target: [commDays.handle, commDays.day, commDays.channel],
          set: { ...row, updatedAt: now },
        })
        .run();
      result.days++;
      const personId = owners.get(handle);
      if (!personId || d.channel !== 'message' || d.day < since) continue;
      const key = `${personId}:${d.day}`;
      const agg = perPersonDay.get(key) ?? {
        personId,
        day: d.day,
        sent: 0,
        received: 0,
        first: null,
      };
      agg.sent += row.outbound;
      agg.received += row.inbound;
      const first = when(d.firstOutAt);
      if (first && (!agg.first || first < agg.first)) agg.first = first;
      perPersonDay.set(key, agg);
    }
    for (const [key, a] of perPersonDay) {
      if (a.sent === 0) continue; // only they wrote: that's "Waiting on you", not a touch
      const body = textBody(a.sent, a.received);
      const existing = t
        .select()
        .from(autoTouches)
        .where(and(eq(autoTouches.source, 'messages'), eq(autoTouches.key, key)))
        .get();
      if (existing) {
        if (existing.touchId)
          t.update(touches)
            .set({ body })
            .where(and(eq(touches.id, existing.touchId), isNull(touches.deletedAt)))
            .run();
        continue;
      }
      const [from, to] = dayBounds(a.day);
      // You logged that day's texting yourself: leave it be.
      const touchId = manualTouch(t, a.personId, ['text'], from, to)
        ? null
        : logTouch(t, {
            personIds: [a.personId],
            kind: 'text',
            occurredAt: a.first && a.first <= now ? a.first : new Date(Math.min(+to, +now)),
            body,
          });
      t.insert(autoTouches)
        .values({ source: 'messages', key, personId: a.personId, touchId })
        .run();
      if (touchId) result.touches++;
    }

    // Calls that connected become touches.
    for (const c of input.calls ?? []) {
      if (!c || typeof c.id !== 'string' || !c.id) continue;
      const handle = handleKey(c.handle);
      const at = when(c.at);
      const personId = handle ? owners.get(handle) : undefined;
      if (!personId || !at || at > now || localDay(at) < since) continue;
      if (!c.answered && !(c.outgoing && int(c.seconds) > 0)) continue;
      if (int(c.seconds) === 0) continue;
      const existing = t
        .select({ key: autoTouches.key })
        .from(autoTouches)
        .where(and(eq(autoTouches.source, 'calls'), eq(autoTouches.key, c.id)))
        .get();
      if (existing) continue;
      const margin = 2 * 3600_000;
      const touchId = manualTouch(
        t,
        personId,
        ['call', 'video'],
        new Date(+at - margin),
        new Date(+at + margin),
      )
        ? null
        : logTouch(t, {
            personIds: [personId],
            kind: c.video ? 'video' : 'call',
            occurredAt: at,
            body: callBody({ ...c, seconds: int(c.seconds) }),
          });
      t.insert(autoTouches).values({ source: 'calls', key: c.id, personId, touchId }).run();
      if (touchId) result.touches++;
    }

    // Threads only move forward.
    for (const th of input.threads ?? []) {
      const handle = handleKey(th?.handle);
      if (!handle) continue;
      const lastIn = when(th.lastInAt);
      const lastOut = when(th.lastOutAt);
      if (!lastIn && !lastOut) continue;
      const row = t.select().from(commThreads).where(eq(commThreads.handle, handle)).get();
      const newerIn = !!lastIn && (!row?.lastInAt || lastIn >= row.lastInAt);
      const next = {
        lastInAt: newerIn ? lastIn : (row?.lastInAt ?? null),
        lastOutAt:
          lastOut && (!row?.lastOutAt || lastOut > row.lastOutAt)
            ? lastOut
            : (row?.lastOutAt ?? null),
        lastInKind: newerIn
          ? th.lastInKind === 'missed_call'
            ? ('missed_call' as const)
            : ('message' as const)
          : (row?.lastInKind ?? null),
        lastInPreview: newerIn
          ? th.lastInKind === 'missed_call'
            ? null
            : preview(th.lastInPreview)
          : (row?.lastInPreview ?? null),
      };
      if (row) {
        t.update(commThreads)
          .set({ ...next, updatedAt: now })
          .where(eq(commThreads.handle, handle))
          .run();
      } else {
        t.insert(commThreads)
          .values({ handle, ...next })
          .run();
      }
      result.threads++;
    }

    // Notes to yourself become capture suggestions.
    for (const c of input.captures ?? []) {
      const text = (c?.text ?? '').replace(/￼/g, '').trim().slice(0, 2000);
      const at = when(c?.at);
      if (!text || !at || typeof c.id !== 'string' || !c.id) continue;
      // Old ones (a first sync, a restored database) aren't news.
      if (+now - +at > 3 * 86400_000) continue;
      if (addCapture(t, { id: c.id, at, text })) result.captures++;
    }
  });

  setSetting(db, LAST_KEY, {
    at: now.toISOString(),
    days: result.days,
    touches: result.touches,
    captures: result.captures,
  } satisfies CommsRun);
  return result;
}

const fingerprint = (text: string) =>
  createHash('sha256').update(text.toLowerCase().replace(/\s+/g, ' ')).digest('hex').slice(0, 32);

/**
 * A capture suggestion, unless this message (or the same words a few minutes
 * either side: iMessage to yourself can show up as sent and received) is
 * already in.
 */
function addCapture(db: Database, c: { id: string; at: Date; text: string }): boolean {
  const fp = fingerprint(c.text);
  const known = db
    .select({ id: syncSuggestions.id })
    .from(syncSuggestions)
    .where(and(eq(syncSuggestions.source, MESSAGES_SOURCE), eq(syncSuggestions.externalId, c.id)))
    .get();
  if (known) return false;
  const twin = db
    .select({ id: syncSuggestions.id })
    .from(syncSuggestions)
    .where(
      and(
        eq(syncSuggestions.source, MESSAGES_SOURCE),
        eq(syncSuggestions.fingerprint, fp),
        gte(syncSuggestions.occurredAt, new Date(+c.at - 10 * 60_000)),
        lte(syncSuggestions.occurredAt, new Date(+c.at + 10 * 60_000)),
      ),
    )
    .get();
  if (twin) return false;
  db.insert(syncSuggestions)
    .values({
      kind: 'capture',
      source: MESSAGES_SOURCE,
      externalId: c.id,
      personId: null,
      payload: { text: c.text, at: c.at.toISOString() },
      fingerprint: fp,
      occurredAt: c.at,
      status: 'pending',
    })
    .run();
  return true;
}

/** Mark a capture suggestion done (after it was saved from the capture box). */
export function finishCapture(
  db: Database,
  id: string,
  opts: { touchId?: string | null; now?: Date } = {},
): boolean {
  const res = db
    .update(syncSuggestions)
    .set({ status: 'accepted', resolvedAt: opts.now ?? new Date(), touchId: opts.touchId ?? null })
    .where(
      and(
        eq(syncSuggestions.id, id),
        eq(syncSuggestions.kind, 'capture'),
        eq(syncSuggestions.status, 'pending'),
      ),
    )
    .run();
  return res.changes > 0;
}

export function commsStatus(db: Database) {
  const handles =
    db
      .select({ n: sql<number>`count(distinct ${commDays.handle})` })
      .from(commDays)
      .get()?.n ?? 0;
  return {
    last: getSetting<CommsRun>(db, LAST_KEY) ?? null,
    touchSince: getSetting<string>(db, SINCE_KEY) ?? null,
    handles,
    waiting: waitingOnYou(db, new Date(), { limit: 500 }).length,
  };
}

// ─── Waiting on you ───────────────────────────────────────────────────────────

export interface WaitingItem {
  personId: string;
  name: string;
  /** When they last wrote or called. */
  at: Date;
  kind: 'message' | 'missed_call';
  preview: string | null;
  /** The phone or email they used, as stored on their page (for a Messages link). */
  address: string | null;
}

/**
 * People in the CRM whose last message or call to you (in the last 30 days)
 * came after anything you sent them, any touch you logged, and your last
 * "Done". Newest first.
 */
export function waitingOnYou(
  db: Database,
  now = new Date(),
  opts: { limit?: number; days?: number } = {},
): WaitingItem[] {
  const cutoff = new Date(+now - (opts.days ?? WAITING_DAYS) * 86400_000);
  const open = db
    .select()
    .from(commThreads)
    .where(
      and(
        gte(commThreads.lastInAt, cutoff),
        sql`(${commThreads.lastOutAt} is null or ${commThreads.lastInAt} > ${commThreads.lastOutAt})`,
        sql`(${commThreads.dismissedAt} is null or ${commThreads.lastInAt} > ${commThreads.dismissedAt})`,
      ),
    )
    .all();
  if (!open.length) return [];

  // Who each handle is, and every handle of those people.
  const byPerson = new Map<string, { handle: string; value: string }[]>();
  const owner = new Map<string, string>();
  for (const r of db
    .select({ kind: contactMethods.kind, value: contactMethods.value, personId: people.id })
    .from(contactMethods)
    .innerJoin(people, eq(people.id, contactMethods.personId))
    .where(
      and(
        inArray(contactMethods.kind, ['email', 'phone']),
        isNull(people.deletedAt),
        isNull(people.archivedAt),
      ),
    )
    .all()) {
    const key = methodKey(r.kind, r.value);
    if (!key) continue;
    if (!owner.has(key)) owner.set(key, r.personId);
    byPerson.set(r.personId, [
      ...(byPerson.get(r.personId) ?? []),
      { handle: key, value: r.value },
    ]);
  }

  const latest = new Map<string, (typeof open)[number]>();
  for (const th of open) {
    const personId = owner.get(th.handle);
    if (!personId) continue;
    const prev = latest.get(personId);
    if (!prev || th.lastInAt! > prev.lastInAt!) latest.set(personId, th);
  }
  if (!latest.size) return [];

  const ids = [...latest.keys()];
  const others = new Map<string, (typeof open)[number]>();
  const allHandles = ids.flatMap((id) => (byPerson.get(id) ?? []).map((h) => h.handle));
  for (let i = 0; i < allHandles.length; i += 500) {
    for (const th of db
      .select()
      .from(commThreads)
      .where(inArray(commThreads.handle, allHandles.slice(i, i + 500)))
      .all())
      others.set(th.handle, th);
  }
  const persons = new Map<
    string,
    { firstName: string; lastName: string | null; lastTouchAt: Date | null }
  >();
  for (let i = 0; i < ids.length; i += 500) {
    for (const p of db
      .select({
        id: people.id,
        firstName: people.firstName,
        lastName: people.lastName,
        lastTouchAt: people.lastTouchAt,
      })
      .from(people)
      .where(inArray(people.id, ids.slice(i, i + 500)))
      .all())
      persons.set(p.id, p);
  }

  const out: WaitingItem[] = [];
  for (const [personId, th] of latest) {
    const p = persons.get(personId);
    if (!p) continue;
    const at = th.lastInAt!;
    // Answered on another number or address, or you logged a touch since, or said "Done".
    const handled = (byPerson.get(personId) ?? []).some((h) => {
      const o = others.get(h.handle);
      return (o?.lastOutAt && o.lastOutAt >= at) || (o?.dismissedAt && o.dismissedAt >= at);
    });
    if (handled || (p.lastTouchAt && p.lastTouchAt > at)) continue;
    const used = (byPerson.get(personId) ?? []).find((h) => h.handle === th.handle);
    out.push({
      personId,
      name: fullName(p),
      at,
      kind: th.lastInKind === 'missed_call' ? 'missed_call' : 'message',
      preview: th.lastInPreview,
      address: used?.value ?? null,
    });
  }
  out.sort((a, b) => +b.at - +a.at);
  return opts.limit ? out.slice(0, opts.limit) : out;
}

/**
 * "Done" for someone in Waiting on you. Returns what to put back for Undo.
 */
export function dismissWaiting(
  db: Database,
  personId: string,
  now = new Date(),
): { handle: string; dismissedAt: Date | null }[] {
  const handles = db
    .select({ kind: contactMethods.kind, value: contactMethods.value })
    .from(contactMethods)
    .where(
      and(eq(contactMethods.personId, personId), inArray(contactMethods.kind, ['email', 'phone'])),
    )
    .all()
    .map((r) => methodKey(r.kind, r.value))
    .filter((h): h is string => !!h);
  if (!handles.length) return [];
  const before = db
    .select({ handle: commThreads.handle, dismissedAt: commThreads.dismissedAt })
    .from(commThreads)
    .where(inArray(commThreads.handle, handles))
    .all();
  db.update(commThreads)
    .set({ dismissedAt: now })
    .where(inArray(commThreads.handle, handles))
    .run();
  return before;
}

export function restoreWaiting(
  db: Database,
  before: { handle: string; dismissedAt: Date | null }[],
): void {
  for (const b of before)
    db.update(commThreads)
      .set({ dismissedAt: b.dismissedAt })
      .where(eq(commThreads.handle, b.handle))
      .run();
}
