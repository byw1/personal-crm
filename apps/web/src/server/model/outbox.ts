/**
 * Sending texts from the CRM. Every text starts as something you can read
 * and edit, and goes out only when you tap Send:
 *
 *  - **Through the Mac** (Settings → Texts, off until you turn it on): Send
 *    queues the row with a short Undo window (`send_after`). The Mac app asks
 *    for queued rows past that window, claims each one (`sending`), sends it
 *    with Messages and reports `sent` or `failed`. A failed or unconfirmed
 *    text is never retried by itself.
 *  - **On this device** (the default, and the fallback when the Mac app is
 *    away): Send opens the phone's own Messages app with the text filled in
 *    (an `sms:` link), and the CRM logs it as texted. You still press send
 *    in Messages.
 *
 * Either way a sent text logs a "text" touch, which resets their cadence.
 */
import {
  and,
  asc,
  circles,
  contactMethods,
  desc,
  eq,
  getSetting,
  inArray,
  isNull,
  lte,
  ne,
  notes,
  outbox,
  people,
  setSetting,
  talkingPoints,
  type Database,
  type OutboxRow,
} from '@crm/db';
import { draftText, fullName, initials, textHandle } from '@crm/core/shared';
import { MAC_SEEN_KEY } from '../notify/settings';
import { duePeople, upcomingDates } from './today';
import * as m from './mutations';

// ─── Settings ────────────────────────────────────────────────────────────────

export interface TextSettings {
  /** Send through Messages on the Mac running the CRM. Off until turned on. */
  sendFromMac: boolean;
  /** Seconds a queued text waits (Undo) before the Mac may send it. */
  undoSeconds: number;
}

export const TEXTS_KEY = 'texts';
const DEFAULT_TEXTS: TextSettings = { sendFromMac: false, undoSeconds: 10 };

export function textSettings(db: Database): TextSettings {
  const raw = (getSetting<Partial<TextSettings>>(db, TEXTS_KEY) ?? {}) as Partial<TextSettings>;
  const undo = Number(raw.undoSeconds);
  return {
    sendFromMac: raw.sendFromMac === true,
    undoSeconds:
      Number.isInteger(undo) && undo >= 5 && undo <= 60 ? undo : DEFAULT_TEXTS.undoSeconds,
  };
}

export function saveTextSettings(db: Database, s: Partial<TextSettings>): TextSettings {
  const next = { ...textSettings(db), ...s };
  setSetting(db, TEXTS_KEY, next);
  return textSettings(db);
}

/** The Mac app has checked in within the last 90 seconds (it asks every 10). */
export function macOnline(db: Database, now = new Date()): boolean {
  const seen = getSetting<string>(db, MAC_SEEN_KEY);
  return !!seen && now.getTime() - new Date(seen).getTime() < 90_000;
}

/** How Send works right now. */
export function sendMode(db: Database, now = new Date()): 'mac' | 'device' {
  return textSettings(db).sendFromMac && macOnline(db, now) ? 'mac' : 'device';
}

// ─── Who to text ─────────────────────────────────────────────────────────────

/** Their number for texts: a primary phone first, else any phone, else an email (iMessage). */
export function textHandleFor(db: Database, personId: string): string | null {
  const rows = db
    .select({ kind: contactMethods.kind, value: contactMethods.value })
    .from(contactMethods)
    .where(
      and(eq(contactMethods.personId, personId), inArray(contactMethods.kind, ['phone', 'email'])),
    )
    .orderBy(desc(contactMethods.isPrimary), asc(contactMethods.sort))
    .all();
  for (const kind of ['phone', 'email'] as const) {
    for (const r of rows) {
      if (r.kind !== kind) continue;
      const h = textHandle(r.value);
      if (h) return h;
    }
  }
  return null;
}

export interface SendCard {
  personId: string;
  name: string;
  firstName: string;
  initials: string;
  circle: { name: string; color: string } | null;
  /** Why they're here: "2 weeks overdue", "Birthday today", "From your week plan". */
  reason: string;
  lastTouchAt: Date | null;
  lastNote: string | null;
  points: string[];
  to: string | null;
  /** A saved draft (from the week plan or an earlier edit), if any. */
  draftId: string | null;
  body: string;
}

function weeksText(days: number): string {
  if (days <= 1) return 'due today';
  if (days < 14) return `${days} days overdue`;
  if (days < 60) return `${Math.round(days / 7)} weeks overdue`;
  return `${Math.round(days / 30)} months overdue`;
}

function cardFor(
  db: Database,
  personId: string,
  reason: string,
  today: string,
  draft: OutboxRow | null,
  birthday = false,
): SendCard | null {
  const p = db
    .select({ p: people, c: circles })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(and(eq(people.id, personId), isNull(people.deletedAt)))
    .get();
  if (!p) return null;
  const firstName = p.p.nickname || p.p.firstName;
  const note = db
    .select({ body: notes.body })
    .from(notes)
    .where(and(eq(notes.personId, personId), isNull(notes.deletedAt)))
    .orderBy(desc(notes.createdAt))
    .limit(1)
    .get();
  const points = db
    .select({ body: talkingPoints.body })
    .from(talkingPoints)
    .where(and(eq(talkingPoints.personId, personId), isNull(talkingPoints.doneAt)))
    .orderBy(asc(talkingPoints.createdAt))
    .limit(3)
    .all()
    .map((r) => r.body);
  const last = p.p.lastTouchAt;
  const monthsSince = last ? Math.floor((Date.now() - last.getTime()) / (30 * 864e5)) : null;
  return {
    personId,
    name: fullName(p.p),
    firstName,
    initials: initials(p.p),
    circle: p.c ? { name: p.c.name, color: p.c.color } : null,
    reason,
    lastTouchAt: last,
    lastNote: note?.body.replace(/@\[([^\]\n]+)\]\([^)]+\)/g, '@$1').slice(0, 240) ?? null,
    points,
    to: draft?.to || textHandleFor(db, personId),
    draftId: draft?.id ?? null,
    body:
      draft?.body ?? draftText({ firstName, seed: `${personId}:${today}`, birthday, monthsSince }),
  };
}

/** Plan drafts waiting for `today` or earlier, newest plan first. */
function planDrafts(db: Database, today: string): OutboxRow[] {
  return db
    .select()
    .from(outbox)
    .where(and(eq(outbox.status, 'draft'), lte(outbox.planDay, today)))
    .orderBy(asc(outbox.planDay))
    .all();
}

/**
 * The send screen's stack: birthdays today, texts the week plan put on today
 * (or earlier and not sent), then everyone due, most overdue first. One card
 * per person, at most `limit`.
 */
export function sendQueue(
  db: Database,
  now: Date,
  today: string,
  opts: { limit?: number; personId?: string | null } = {},
): SendCard[] {
  const limit = opts.limit ?? 25;
  const out: SendCard[] = [];
  const seen = new Set<string>();
  const drafts = planDrafts(db, today);
  const draftFor = (pid: string) => drafts.find((d) => d.personId === pid) ?? null;
  const add = (pid: string, reason: string, birthday = false) => {
    if (seen.has(pid) || out.length >= limit) return;
    seen.add(pid);
    const c = cardFor(db, pid, reason, today, draftFor(pid), birthday);
    if (c) out.push(c);
  };
  if (opts.personId) add(opts.personId, 'You picked them');
  for (const d of upcomingDates(db, today, 0)) {
    if (d.daysAway === 0 && d.kind === 'birthday') add(d.person.id, 'Birthday today', true);
  }
  for (const d of drafts)
    add(d.personId, d.source === 'claude' ? 'Drafted by Claude' : 'On your week plan');
  for (const p of duePeople(db, now)) add(p.id, weeksText(-p.dueInDays));
  return out;
}

// ─── Sending ─────────────────────────────────────────────────────────────────

export interface SendResult {
  id: string;
  via: 'mac' | 'device';
  /** For `device`: the `sms:` address to open. */
  to: string;
  /** When the Mac may send it (end of the Undo window). */
  sendAfter: Date | null;
  touchId: string | null;
}

function cleanBody(body: string): string {
  const b = (body ?? '').replace(/\r\n?/g, '\n').trim();
  if (!b) throw new m.InputError('Write the text first.');
  if (b.length > 2000) throw new m.InputError('That text is too long (2,000 characters at most).');
  return b;
}

function cleanTo(to: string | null | undefined): string {
  const h = textHandle(to);
  if (!h) throw new m.InputError('Add a phone number (or iMessage email) for them first.');
  return h;
}

/**
 * Send a text you've read and tapped Send on. `via: 'mac'` queues it for
 * the Mac app (only when sending from the Mac is turned on); `device` logs
 * it as texted at once, for the browser to open Messages.
 */
export function sendText(
  db: Database,
  input: {
    personId: string;
    body: string;
    to?: string | null;
    via: 'mac' | 'device';
    draftId?: string | null;
    source?: OutboxRow['source'];
  },
  now = new Date(),
): SendResult {
  const body = cleanBody(input.body);
  const to = cleanTo(input.to ?? textHandleFor(db, input.personId));
  const person = db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.id, input.personId), isNull(people.deletedAt)))
    .get();
  if (!person) throw new m.InputError('That person isn’t in your CRM any more.');
  const settings = textSettings(db);
  if (input.via === 'mac' && !settings.sendFromMac) {
    throw new m.InputError('Sending from the Mac is off. Turn it on in Settings → Texts.');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const sendAfter =
      input.via === 'mac' ? new Date(now.getTime() + settings.undoSeconds * 1000) : null;
    let touchId: string | null = null;
    if (input.via === 'device') {
      touchId = m.logTouch(t, { personIds: [input.personId], kind: 'text', body, occurredAt: now });
    }
    const values = {
      to,
      body,
      status: (input.via === 'mac' ? 'queued' : 'sent') as OutboxRow['status'],
      via: input.via,
      sendAfter,
      sentAt: input.via === 'device' ? now : null,
      touchId,
      error: null,
    };
    let id: string | null = null;
    if (input.draftId) {
      id =
        t
          .update(outbox)
          .set(values)
          .where(
            and(
              eq(outbox.id, input.draftId),
              eq(outbox.personId, input.personId),
              inArray(outbox.status, ['draft', 'failed', 'cancelled']),
            ),
          )
          .returning({ id: outbox.id })
          .get()?.id ?? null;
    }
    if (!id) {
      id = t
        .insert(outbox)
        .values({ ...values, personId: input.personId, source: input.source ?? 'send' })
        .returning({ id: outbox.id })
        .get().id;
    }
    // Any other drafts for them are used up by this one.
    t.update(outbox)
      .set({ status: 'cancelled' })
      .where(
        and(eq(outbox.personId, input.personId), eq(outbox.status, 'draft'), ne(outbox.id, id)),
      )
      .run();
    return { id, via: input.via, to, sendAfter, touchId };
  });
}

/**
 * Take a send back: a queued text the Mac hasn't picked up is cancelled; a
 * text handed to this device has its logged touch removed. A text the Mac
 * already sent can't be unsent.
 */
export function undoSend(db: Database, id: string): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const row = t.select().from(outbox).where(eq(outbox.id, id)).get();
    if (!row) throw new m.InputError('That text isn’t there any more.');
    if (row.status === 'queued' || (row.status === 'sent' && row.via === 'device')) {
      if (row.touchId) m.deleteTouch(t, row.touchId);
      t.update(outbox)
        .set({
          status: row.planDay ? 'draft' : 'cancelled',
          touchId: null,
          sentAt: null,
          sendAfter: null,
        })
        .where(eq(outbox.id, id))
        .run();
      return;
    }
    if (row.status === 'sending' || row.status === 'sent') {
      throw new m.InputError('Too late: your Mac has already sent it.');
    }
  });
}

/** Save an edited text without sending it (the week plan's drafts). */
export function saveDraft(
  db: Database,
  input: { personId: string; body: string; planDay?: string | null; source?: OutboxRow['source'] },
): string {
  const body = cleanBody(input.body);
  return db
    .insert(outbox)
    .values({
      personId: input.personId,
      to: textHandleFor(db, input.personId) ?? '',
      body,
      status: 'draft',
      source: input.source ?? 'send',
      planDay: input.planDay ?? null,
    })
    .returning({ id: outbox.id })
    .get().id;
}

/** Send a failed text again (only when you tap Retry). */
export function retrySend(db: Database, id: string, now = new Date()): void {
  const row = db.select().from(outbox).where(eq(outbox.id, id)).get();
  if (!row || row.status !== 'failed') throw new m.InputError('Only a failed text can be retried.');
  if (!textSettings(db).sendFromMac) {
    throw new m.InputError('Sending from the Mac is off. Turn it on in Settings → Texts.');
  }
  db.update(outbox)
    .set({ status: 'queued', error: null, claimedAt: null, sendAfter: now })
    .where(eq(outbox.id, id))
    .run();
}

export interface OutboxItem {
  id: string;
  personId: string;
  name: string;
  body: string;
  status: OutboxRow['status'];
  via: OutboxRow['via'];
  error: string | null;
  at: Date;
}

/** Texts sent or waiting lately, newest first, for the send screen. */
export function recentTexts(db: Database, now = new Date(), days = 3): OutboxItem[] {
  const since = new Date(now.getTime() - days * 864e5);
  return db
    .select({ o: outbox, p: people })
    .from(outbox)
    .innerJoin(people, eq(people.id, outbox.personId))
    .where(and(inArray(outbox.status, ['queued', 'sending', 'sent', 'failed'])))
    .orderBy(desc(outbox.updatedAt))
    .limit(30)
    .all()
    .filter(({ o }) => o.updatedAt >= since || o.status !== 'sent')
    .map(({ o, p }) => ({
      id: o.id,
      personId: o.personId,
      name: fullName(p),
      body: o.body,
      status: o.status,
      via: o.via,
      error: o.error,
      at: o.sentAt ?? o.updatedAt,
    }));
}

// ─── The Mac app's side ──────────────────────────────────────────────────────

/** How long a claimed text may go without a report before it counts as failed. */
const CLAIM_TIMEOUT_MS = 5 * 60_000;

/**
 * Queued texts the Mac may send now (past their Undo window). Only when
 * sending from the Mac is on. Texts claimed long ago with no answer are
 * marked failed here (never re-sent: check Messages first).
 */
export function outboxForMac(
  db: Database,
  now = new Date(),
): { id: string; to: string; body: string; name: string }[] {
  db.update(outbox)
    .set({
      status: 'failed',
      error: 'Your Mac didn’t confirm this one. Check Messages before you retry.',
    })
    .where(
      and(
        eq(outbox.status, 'sending'),
        lte(outbox.claimedAt, new Date(now.getTime() - CLAIM_TIMEOUT_MS)),
      ),
    )
    .run();
  if (!textSettings(db).sendFromMac) return [];
  return db
    .select({ o: outbox, p: people })
    .from(outbox)
    .innerJoin(people, eq(people.id, outbox.personId))
    .where(and(eq(outbox.status, 'queued'), lte(outbox.sendAfter, now), isNull(people.deletedAt)))
    .orderBy(asc(outbox.sendAfter))
    .limit(10)
    .all()
    .map(({ o, p }) => ({ id: o.id, to: o.to, body: o.body, name: fullName(p) }));
}

/** The Mac is about to send this one. False if it was cancelled or taken already. */
export function claimForMac(db: Database, id: string, now = new Date()): boolean {
  if (!textSettings(db).sendFromMac) return false;
  const row = db
    .update(outbox)
    .set({ status: 'sending', claimedAt: now })
    .where(and(eq(outbox.id, id), eq(outbox.status, 'queued'), lte(outbox.sendAfter, now)))
    .returning({ id: outbox.id })
    .get();
  return !!row;
}

/** What happened when the Mac sent it. A sent text logs a "text" touch. */
export function reportFromMac(
  db: Database,
  id: string,
  result: { ok: boolean; error?: string | null },
  now = new Date(),
): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const row = t.select().from(outbox).where(eq(outbox.id, id)).get();
    if (!row || (row.status !== 'sending' && row.status !== 'failed')) return;
    if (!result.ok) {
      t.update(outbox)
        .set({
          status: 'failed',
          error: (result.error || 'Messages couldn’t send it.').slice(0, 500),
        })
        .where(eq(outbox.id, id))
        .run();
      return;
    }
    const touchId = row.touchId
      ? row.touchId
      : m.logTouch(t, { personIds: [row.personId], kind: 'text', body: row.body, occurredAt: now });
    t.update(outbox)
      .set({ status: 'sent', sentAt: now, error: null, touchId })
      .where(eq(outbox.id, id))
      .run();
  });
}

/** Counts for Today and the settings page. */
export function outboxCounts(db: Database): { queued: number; failed: number } {
  const rows = db
    .select({ status: outbox.status })
    .from(outbox)
    .where(inArray(outbox.status, ['queued', 'sending', 'failed']))
    .all();
  return {
    queued: rows.filter((r) => r.status !== 'failed').length,
    failed: rows.filter((r) => r.status === 'failed').length,
  };
}
