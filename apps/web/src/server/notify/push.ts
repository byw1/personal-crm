import { sendNotification, type PushSubscription as WebPushSubscription } from 'web-push';
import { eq, pushSubscriptions, sql, type Database } from '@crm/db';
import { vapidKeys, vapidSubject } from './vapid';

export interface PushMessage {
  id: string;
  title: string;
  body: string;
  url: string;
  /** Buttons (Done, Snooze, Text), each with its signed token. */
  actions?: { action: string; title: string; token: string }[];
}

/**
 * Send one notification to every signed-up browser and phone. A push service
 * answering 404 or 410 means that subscription is gone (app removed,
 * permission withdrawn), so it is deleted. Returns how many got it.
 */
export async function sendPushToAll(
  db: Database,
  msg: PushMessage,
): Promise<{ sent: number; failed: number }> {
  const subs = db.select().from(pushSubscriptions).all();
  if (!subs.length) return { sent: 0, failed: 0 };
  const keys = vapidKeys(db);
  const vapidDetails = { subject: vapidSubject(db), ...keys };
  const payload = JSON.stringify({
    title: msg.title,
    body: msg.body,
    url: msg.url,
    tag: msg.id,
    actions: msg.actions ?? [],
  });
  let sent = 0;
  let failed = 0;
  await Promise.all(
    subs.map(async (s) => {
      const sub: WebPushSubscription = {
        endpoint: s.endpoint,
        keys: { p256dh: s.p256dh, auth: s.auth },
      };
      try {
        await sendNotification(sub, payload, {
          vapidDetails,
          TTL: 12 * 3600,
          urgency: 'normal',
          timeout: 15_000,
        });
        sent++;
        db.update(pushSubscriptions)
          .set({ lastSentAt: new Date(), lastError: null, failures: 0 })
          .where(eq(pushSubscriptions.id, s.id))
          .run();
      } catch (err) {
        failed++;
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id)).run();
          return;
        }
        const message =
          (err as { body?: string }).body || (err instanceof Error ? err.message : String(err));
        db.update(pushSubscriptions)
          .set({
            lastError: `${status ? `${status}: ` : ''}${message}`.slice(0, 500),
            failures: sql`${pushSubscriptions.failures} + 1`,
          })
          .where(eq(pushSubscriptions.id, s.id))
          .run();
      }
    }),
  );
  return { sent, failed };
}
