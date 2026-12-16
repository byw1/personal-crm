/**
 * Buttons on notifications: Done, Snooze and Text, on a phone's push, a Mac
 * notification and each line of the digest email.
 *
 * Push and email buttons carry a signed token (HMAC with the app secret)
 * naming exactly one action on one person or reminder, good for 7 days and
 * usable once, so a button works from the lock screen or a mail app without
 * a sign-in but can't be forged or replayed. The Mac app is already trusted
 * (local token) and names the notification instead.
 *
 * Nothing here sends a message: "Text" only opens the send screen.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  and,
  eq,
  ensureAppSecret,
  getSetting,
  isNull,
  notifications,
  people,
  reminders,
  setSetting,
  type Database,
  type NotificationRow,
} from '@crm/db';
import { addDays, fullName, todayIn } from '@crm/core/shared';
import * as m from '../model/mutations';

export type NotifyAction = 'done' | 'snooze' | 'text';

export interface ActionTarget {
  personId?: string | null;
  reminderId?: string | null;
}

interface TokenBody extends ActionTarget {
  a: NotifyAction;
  /** Expires, epoch seconds. */
  x: number;
  /** Nonce: each token works once. */
  j: string;
}

const TTL_S = 7 * 86400;
const USED_KEY = 'notify.act_used';

function key(): Buffer {
  const secret = process.env.APP_SECRET || ensureAppSecret();
  return createHmac('sha256', 'notify-act').update(secret).digest();
}

const sign = (data: string) => createHmac('sha256', key()).update(data).digest('base64url');

export function signAction(action: NotifyAction, target: ActionTarget, now = new Date()): string {
  const body: TokenBody = {
    a: action,
    personId: target.personId ?? undefined,
    reminderId: target.reminderId ?? undefined,
    x: Math.floor(now.getTime() / 1000) + TTL_S,
    j: randomBytes(9).toString('base64url'),
  };
  const data = Buffer.from(JSON.stringify(body)).toString('base64url');
  return `${data}.${sign(data)}`;
}

/** The token's action, or null if it's forged, mangled or expired. */
export function readAction(token: string, now = new Date()): TokenBody | null {
  const [data, mac] = String(token ?? '').split('.');
  if (!data || !mac || data.length > 1000) return null;
  const want = Buffer.from(sign(data));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as TokenBody;
    if (!['done', 'snooze', 'text'].includes(body.a)) return null;
    if (typeof body.x !== 'number' || body.x * 1000 < now.getTime()) return null;
    return body;
  } catch {
    return null;
  }
}

function alreadyUsed(db: Database, nonce: string): boolean {
  return (getSetting<string[]>(db, USED_KEY) ?? []).includes(nonce);
}

function markUsed(db: Database, nonce: string): void {
  const list = (getSetting<string[]>(db, USED_KEY) ?? []).filter((n) => n !== nonce);
  setSetting(db, USED_KEY, [...list.slice(-499), nonce]);
}

export interface ActResult {
  ok: boolean;
  message: string;
  /** Where to go next (Text opens the send screen). */
  url?: string;
}

/** What a token would do, in words, for the confirm page. Null if it's bad. */
export function describeAction(db: Database, token: string, now = new Date()): string | null {
  const t = readAction(token, now);
  if (!t) return null;
  const what = targetName(db, t);
  if (!what) return null;
  if (t.a === 'text') return `Text ${what.name}`;
  if (what.kind === 'reminder') {
    return t.a === 'done' ? `Mark “${what.name}” done` : `Snooze “${what.name}” until tomorrow`;
  }
  return t.a === 'done'
    ? `Log that you checked in with ${what.name}`
    : `Snooze ${what.name} for a week`;
}

function targetName(
  db: Database,
  t: ActionTarget,
): { kind: 'reminder' | 'person'; name: string } | null {
  if (t.reminderId) {
    const r = db.select().from(reminders).where(eq(reminders.id, t.reminderId)).get();
    return r ? { kind: 'reminder', name: r.title } : null;
  }
  if (t.personId) {
    const p = db
      .select()
      .from(people)
      .where(and(eq(people.id, t.personId), isNull(people.deletedAt)))
      .get();
    return p ? { kind: 'person', name: fullName(p) } : null;
  }
  return null;
}

/**
 * Do one button's action. Reminders: Done ticks it off, Snooze moves it to
 * tomorrow. People: Done logs a check-in, Snooze waits a week. Text never
 * sends anything; it returns the send screen to open.
 */
export function performAction(
  db: Database,
  action: NotifyAction,
  target: ActionTarget,
  now = new Date(),
): ActResult {
  const today = todayIn(undefined, now);
  if (action === 'text') {
    if (!target.personId) return { ok: false, message: 'There’s no one to text on this one.' };
    return { ok: true, message: 'Opening your text…', url: `/send?person=${target.personId}` };
  }
  if (target.reminderId) {
    const r = db
      .select()
      .from(reminders)
      .where(and(eq(reminders.id, target.reminderId), isNull(reminders.deletedAt)))
      .get();
    if (!r) return { ok: false, message: 'That reminder isn’t there any more.' };
    if (r.doneAt) return { ok: true, message: `“${r.title}” is already done.` };
    if (action === 'done') {
      m.completeReminder(db, r.id, today);
      return { ok: true, message: `Done: ${r.title}` };
    }
    const until = addDays(today, 1);
    m.snoozeReminder(db, r.id, until);
    return { ok: true, message: `Snoozed “${r.title}” until tomorrow.` };
  }
  if (target.personId) {
    const p = db
      .select()
      .from(people)
      .where(and(eq(people.id, target.personId), isNull(people.deletedAt)))
      .get();
    if (!p) return { ok: false, message: 'That person isn’t in your CRM any more.' };
    if (action === 'done') {
      m.logTouch(db, { personIds: [p.id], kind: 'other', occurredAt: now });
      return { ok: true, message: `Logged a check-in with ${fullName(p)}.` };
    }
    m.snoozePerson(db, p.id, addDays(today, 7));
    return { ok: true, message: `Snoozed ${fullName(p)} for a week.` };
  }
  return { ok: false, message: 'There’s nothing to do on this one.' };
}

/** A button press carrying a token (push, email). Each token works once. */
export function performToken(db: Database, token: string, now = new Date()): ActResult {
  const t = readAction(token, now);
  if (!t) return { ok: false, message: 'This button has expired. Open the app instead.', url: '/' };
  if (t.a !== 'text' && alreadyUsed(db, t.j)) return { ok: true, message: 'Already done.' };
  const res = performAction(db, t.a, t, now);
  if (res.ok && t.a !== 'text') markUsed(db, t.j);
  return res;
}

/** A button pressed on a Mac notification, by notification id. */
export function performForNotification(
  db: Database,
  id: string,
  action: NotifyAction,
  now = new Date(),
): ActResult {
  const n = db.select().from(notifications).where(eq(notifications.id, id)).get();
  if (!n) return { ok: false, message: 'That notification is gone.' };
  if (!actionsFor(n).some((a) => a.action === action)) {
    return { ok: false, message: 'That button isn’t on this notification.' };
  }
  return performAction(db, action, { personId: n.personId, reminderId: n.reminderId }, now);
}

export interface NotificationButton {
  action: NotifyAction;
  title: string;
}

/** The buttons a notification shows. The digest gets none (the email has one per line). */
export function actionsFor(
  n: Pick<NotificationRow, 'kind' | 'personId' | 'reminderId'>,
): NotificationButton[] {
  if (n.kind === 'reminder' && n.reminderId) {
    return [
      { action: 'done', title: 'Done' },
      { action: 'snooze', title: 'Tomorrow' },
      ...(n.personId ? [{ action: 'text' as const, title: 'Text' }] : []),
    ];
  }
  if ((n.kind === 'date' || n.kind === 'plan') && n.personId) {
    return [{ action: 'text', title: 'Text' }];
  }
  return [];
}

/** The buttons with a signed token each, for a web push payload. */
export function signedActionsFor(
  n: Pick<NotificationRow, 'kind' | 'personId' | 'reminderId'>,
  now = new Date(),
): (NotificationButton & { token: string })[] {
  return actionsFor(n).map((b) => ({
    ...b,
    token: signAction(b.action, { personId: n.personId, reminderId: n.reminderId }, now),
  }));
}
