/**
 * The notification engine. Once a minute `notifyTick`:
 *
 *  1. queues today's digest and alerts in the jobs table once their time has
 *     come (dedupe keys make each happen once a day);
 *  2. runs those jobs: each makes rows in `notifications` (held to the end of
 *     quiet hours when made inside them) and queues the digest email;
 *  3. sends any rows that are ready by web push.
 *
 * The Mac app picks rows up itself through /api/local/notifications.
 * Senders are passed in so tests can run the whole thing without a network.
 */
import {
  and,
  claimJob,
  completeJob,
  enqueueJob,
  eq,
  failJob,
  gt,
  isNull,
  lte,
  notifications,
  setSetting,
  type Database,
  type NotificationRow,
} from '@crm/db';
import {
  dateAlert,
  deliveryTime,
  digestText,
  localClock,
  parseTime,
  reminderAlert,
  type DigestInput,
  type DigestText,
  type NotificationSettings,
} from '@crm/core/shared';
import { duePeople, dueReminders, upcomingDates } from '../model/today';
import { meetingsToPing } from '../model/debrief';
import { digestEmail, type EmailMessage } from './email';
import { appUrl, loadNotifySettings, MAC_SEEN_KEY } from './settings';

export interface Senders {
  push(db: Database, n: NotificationRow): Promise<unknown>;
  email(s: NotificationSettings['email'], msg: EmailMessage): Promise<void>;
}

export const JOB_KINDS = ['notify:digest', 'notify:alerts', 'notify:email'] as const;

/** Rows older than this are never delivered (the Mac or phone was away too long). */
const STALE_MS = 24 * 3600_000;

/** The digest is skipped when the server comes up more than this long after its time. */
const DIGEST_GRACE_MIN = 4 * 60;

export async function notifyTick(db: Database, senders: Senders, now = new Date()): Promise<void> {
  const settings = loadNotifySettings(db);
  scheduleToday(db, settings, now);
  makeMeetingPings(db, settings, now);
  await runJobs(db, settings, senders, now);
  await deliverPush(db, settings, senders, now);
}

/** Queue the digest and the alerts once their time of day has come. */
export function scheduleToday(db: Database, s: NotificationSettings, now: Date): void {
  const { day, minutes } = localClock(now, s.timeZone);
  const digestAt = parseTime(s.digest.time)!;
  if (s.digest.enabled && minutes >= digestAt && minutes < digestAt + DIGEST_GRACE_MIN) {
    enqueueJob(db, 'notify:digest', { day }, { dedupeKey: `notify:digest:${day}`, runAt: now });
  }
  if (s.alerts.enabled && minutes >= parseTime(s.alerts.time)!) {
    enqueueJob(db, 'notify:alerts', { day }, { dedupeKey: `notify:alerts:${day}`, runAt: now });
  }
}

async function runJobs(db: Database, s: NotificationSettings, senders: Senders, now: Date) {
  for (let i = 0; i < 25; i++) {
    const job = claimJob(db, { kinds: [...JOB_KINDS], now });
    if (!job) return;
    try {
      const p = (job.payload ?? {}) as Record<string, any>;
      if (job.kind === 'notify:digest') makeDigest(db, s, p.day, now);
      else if (job.kind === 'notify:alerts') makeAlerts(db, s, p.day, now);
      else if (job.kind === 'notify:email') {
        const fresh = loadNotifySettings(db);
        if (fresh.channels.email) await senders.email(fresh.email, p.message as EmailMessage);
        if (p.notificationId) {
          db.update(notifications)
            .set({ emailSentAt: new Date() })
            .where(eq(notifications.id, p.notificationId))
            .run();
        }
      }
      completeJob(db, job.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[notify] ${job.kind} failed: ${message}`);
      failJob(db, job.id, message, job.attempts);
    }
  }
}

/** Everything the digest covers on `day`. */
export function digestInput(db: Database, day: string, now: Date): DigestInput {
  return {
    due: duePeople(db, now),
    reminders: dueReminders(db, day),
    // Dates today, plus those inside their own "remind me N days before" window.
    dates: upcomingDates(db, day, 0),
  };
}

export function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Make the digest row (unless nothing is due) and queue its email. */
export function makeDigest(
  db: Database,
  s: NotificationSettings,
  day: string,
  now: Date,
  opts: { force?: boolean } = {},
): { text: DigestText; notification: NotificationRow | null } {
  const text = digestText(digestInput(db, day, now));
  if (text.empty && !opts.force) return { text, notification: null };
  const n = createNotification(db, s, {
    kind: 'digest',
    title: text.title,
    body: text.body,
    url: '/',
    dedupeKey: opts.force ? null : `digest:${day}`,
    now,
    ignoreQuiet: opts.force,
  });
  if (n && s.channels.email && !text.empty) {
    const base = appUrl(db);
    enqueueJob(
      db,
      'notify:email',
      { notificationId: n.id, message: digestEmail(text, dayLabel(day), base) },
      { dedupeKey: opts.force ? undefined : `notify:email:digest:${day}`, runAt: now },
    );
  }
  return { text, notification: n };
}

/** One row per reminder that comes due today and per date today (or at its reminder lead). */
export function makeAlerts(db: Database, s: NotificationSettings, day: string, now: Date): number {
  let made = 0;
  for (const r of dueReminders(db, day)) {
    if (r.showOn !== day) continue;
    const a = reminderAlert(r);
    if (
      createNotification(db, s, {
        kind: 'reminder',
        ...a,
        dedupeKey: `reminder:${r.id}:${day}`,
        now,
      })
    )
      made++;
  }
  for (const d of upcomingDates(db, day, 0)) {
    if (d.daysAway !== 0 && d.daysAway !== d.remindDaysBefore) continue;
    const a = dateAlert(d);
    const key = `date:${d.id}:${d.nextYear}:${d.daysAway}`;
    if (createNotification(db, s, { kind: 'date', ...a, dedupeKey: key, now })) made++;
  }
  return made;
}

/**
 * "How did it go with Sarah?" once a calendar meeting with people here has
 * ended, and "Meeting notes to sort" when a transcript is sent in. Each one
 * once (dedupe key), held through quiet hours like the rest.
 */
export function makeMeetingPings(db: Database, s: NotificationSettings, now: Date): number {
  if (!s.meetings.enabled) return 0;
  let made = 0;
  for (const m of meetingsToPing(db, now)) {
    const { id: _id, ...n } = m;
    if (createNotification(db, s, { kind: 'meeting', ...n, now })) made++;
  }
  return made;
}

export function createNotification(
  db: Database,
  s: NotificationSettings,
  n: {
    kind: NotificationRow['kind'];
    title: string;
    body: string;
    url: string;
    dedupeKey: string | null;
    now: Date;
    ignoreQuiet?: boolean;
  },
): NotificationRow | null {
  return (
    db
      .insert(notifications)
      .values({
        kind: n.kind,
        title: n.title,
        body: n.body,
        url: n.url,
        dedupeKey: n.dedupeKey,
        deliverAfter: n.ignoreQuiet ? n.now : deliveryTime(n.now, s),
        createdAt: n.now,
      })
      .onConflictDoNothing({ target: notifications.dedupeKey })
      .returning()
      .get() ?? null
  );
}

/** Rows ready for a channel: not yet sent there, past quiet hours, under a day old. */
function ready(db: Database, column: 'pushSentAt' | 'macSentAt', now: Date): NotificationRow[] {
  return db
    .select()
    .from(notifications)
    .where(
      and(
        isNull(notifications[column]),
        lte(notifications.deliverAfter, now),
        gt(notifications.createdAt, new Date(now.getTime() - STALE_MS)),
      ),
    )
    .orderBy(notifications.createdAt)
    .limit(50)
    .all();
}

async function deliverPush(db: Database, s: NotificationSettings, senders: Senders, now: Date) {
  if (!s.channels.push) return;
  for (const n of ready(db, 'pushSentAt', now)) {
    // Mark first: a slow or failing push service must not mean repeats.
    db.update(notifications).set({ pushSentAt: now }).where(eq(notifications.id, n.id)).run();
    try {
      await senders.push(db, n);
    } catch (err) {
      console.error('[notify] push failed:', err);
    }
  }
}

/** For the Mac app: what to show now. Remembers when it last asked. */
export function pendingForMac(db: Database, now = new Date()): NotificationRow[] {
  setSetting(db, MAC_SEEN_KEY, now.toISOString());
  if (!loadNotifySettings(db).channels.mac) return [];
  return ready(db, 'macSentAt', now);
}

export function ackMac(db: Database, ids: string[], now = new Date()): void {
  for (const id of ids.slice(0, 100)) {
    db.update(notifications).set({ macSentAt: now }).where(eq(notifications.id, id)).run();
  }
}
