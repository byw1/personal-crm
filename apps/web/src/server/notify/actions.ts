'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { eq, getDb, notifications, pushSubscriptions, setSetting } from '@crm/db';
import {
  digestText,
  isValidTimeZone,
  localClock,
  parseTime,
  pushDeviceLabel,
} from '@crm/core/shared';
import type { ActionState } from '@/server/actions';
import { requireUser } from '@/server/session';
import { digestEmail, emailProblem, sendEmail } from './email';
import { createNotification, dayLabel, digestInput, makeDigest } from './engine';
import { sendPushToAll } from './push';
import { runJob } from '../jobs/host';
import {
  APP_URL_KEY,
  appUrl,
  loadNotifySettings,
  saveNotifySettings,
  sealSecret,
} from './settings';

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const on = (form: FormData, key: string) => form.get(key) === 'on';

/** Remember the address the app is open on, for links in emails. */
async function rememberOrigin() {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  if (!host) return;
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  setSetting(getDb(), APP_URL_KEY, `${proto.split(',')[0]}://${host}`);
}

export async function saveScheduleAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser();
  const values = Object.fromEntries(
    ['timeZone', 'digestTime', 'alertsTime', 'quietStart', 'quietEnd'].map((k) => [
      k,
      str(form, k),
    ]),
  );
  if (!isValidTimeZone(values.timeZone!))
    return { error: 'Pick a time zone from the list.', values };
  for (const k of ['digestTime', 'alertsTime', 'quietStart', 'quietEnd']) {
    if (parseTime(values[k]!) === null) return { error: 'Times look like 08:00.', values };
  }
  const db = getDb();
  const s = loadNotifySettings(db);
  saveNotifySettings(db, {
    ...s,
    timeZone: values.timeZone!,
    digest: { enabled: on(form, 'digestEnabled'), time: values.digestTime! },
    alerts: { enabled: on(form, 'alertsEnabled'), time: values.alertsTime! },
    meetings: { enabled: on(form, 'meetingsEnabled') },
    quiet: { enabled: on(form, 'quietEnabled'), start: values.quietStart!, end: values.quietEnd! },
    channels: { push: on(form, 'push'), mac: on(form, 'mac'), email: on(form, 'email') },
  });
  await rememberOrigin();
  revalidatePath('/settings/notifications');
  return { ok: true };
}

export async function saveEmailAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser();
  const values = Object.fromEntries(
    ['to', 'from', 'host', 'port', 'user'].map((k) => [k, str(form, k)]),
  );
  const port = Number.parseInt(values.port!, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { error: 'The port is a number, usually 587 or 465.', values };
  }
  const email = /^[^\s@]+@[^\s@]+$/;
  if (values.to && !email.test(values.to)) return { error: 'The To address looks wrong.', values };
  const db = getDb();
  const s = loadNotifySettings(db);
  const password = String(form.get('password') ?? '');
  const clear = on(form, 'clearPassword');
  saveNotifySettings(db, {
    ...s,
    email: {
      to: values.to!,
      from: values.from!,
      host: values.host!,
      port,
      secure: on(form, 'secure'),
      user: values.user!,
      passwordEnc: clear ? null : password ? sealSecret(password) : s.email.passwordEnc,
    },
  });
  await rememberOrigin();
  revalidatePath('/settings/notifications');
  return { ok: true };
}

export async function sendTestEmailAction(): Promise<ActionState> {
  await requireUser();
  const db = getDb();
  const s = loadNotifySettings(db);
  const problem = emailProblem(s.email);
  if (problem) return { error: problem };
  const { day } = localClock(new Date(), s.timeZone);
  const text = digestText(digestInput(db, day, new Date()));
  try {
    await sendEmail(s.email, digestEmail(text, dayLabel(day), appUrl(db)));
    return { ok: true };
  } catch (err) {
    return { error: `Couldn't send: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Send a test notification to every phone and browser, and to the Mac app. */
export async function sendTestAction(): Promise<ActionState> {
  await requireUser();
  const db = getDb();
  const s = loadNotifySettings(db);
  const n = createNotification(db, s, {
    kind: 'test',
    title: 'Notifications are on',
    body: 'This is what reminders and your morning digest will look like.',
    url: '/settings/notifications',
    dedupeKey: null,
    now: new Date(),
    ignoreQuiet: true,
  })!;
  const r = await sendPushToAll(db, n);
  db.update(notifications).set({ pushSentAt: new Date() }).where(eq(notifications.id, n.id)).run();
  revalidatePath('/settings/notifications');
  if (r.sent === 0 && r.failed > 0)
    return { error: 'The push service refused it. See the device list.' };
  return { ok: true };
}

/** Make and send today's digest now, whatever the time and quiet hours. */
export async function sendDigestNowAction(): Promise<ActionState> {
  await requireUser();
  const db = getDb();
  const s = loadNotifySettings(db);
  const { day } = localClock(new Date(), s.timeZone);
  makeDigest(db, s, day, new Date(), { force: true });
  await runJob('notify');
  revalidatePath('/settings/notifications');
  return { ok: true };
}

export async function subscribePushAction(sub: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}): Promise<ActionState> {
  await requireUser();
  if (
    typeof sub?.endpoint !== 'string' ||
    !/^https:\/\//.test(sub.endpoint) ||
    typeof sub.keys?.p256dh !== 'string' ||
    typeof sub.keys?.auth !== 'string'
  ) {
    return { error: 'The browser sent a subscription the server could not read.' };
  }
  const ua = (await headers()).get('user-agent') ?? '';
  const db = getDb();
  db.insert(pushSubscriptions)
    .values({
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      label: pushDeviceLabel(ua),
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { p256dh: sub.keys.p256dh, auth: sub.keys.auth, failures: 0, lastError: null },
    })
    .run();
  await rememberOrigin();
  revalidatePath('/settings/notifications');
  return { ok: true };
}

export async function unsubscribePushAction(endpoint: string): Promise<ActionState> {
  await requireUser();
  getDb().delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).run();
  revalidatePath('/settings/notifications');
  return { ok: true };
}

export async function removePushDeviceAction(form: FormData): Promise<void> {
  await requireUser();
  getDb()
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.id, str(form, 'id')))
    .run();
  revalidatePath('/settings/notifications');
}
