import { getDb, type Database, type NotificationRow } from '@crm/db';
import { notifyTick, type Senders } from './engine';
import { sendEmail } from './email';
import { sendPushToAll } from './push';
import { signedActionsFor } from './act';
import { imapReader } from './imap';

/** The real senders: web push (with its buttons), SMTP, and IMAP for digest replies. */
export const liveSenders: Senders = {
  push: (db: Database, n: NotificationRow) =>
    sendPushToAll(db, {
      id: n.id,
      title: n.title,
      body: n.body,
      url: n.url,
      actions: signedActionsFor(n),
    }),
  email: sendEmail,
  readReplies: imapReader,
};

const g = globalThis as typeof globalThis & {
  __crmNotifyTimer?: ReturnType<typeof setInterval>;
  __crmNotifyBusy?: boolean;
};

/** Run one pass now (also used by "Send test" so it goes out at once). */
export async function notifyNow(): Promise<void> {
  if (g.__crmNotifyBusy) return;
  g.__crmNotifyBusy = true;
  try {
    await notifyTick(getDb(), liveSenders);
  } catch (err) {
    console.error('[notify] tick failed:', err);
  } finally {
    g.__crmNotifyBusy = false;
  }
}

/** Every minute, from instrumentation. CRM_NOTIFICATIONS=0 turns it off. */
export function startNotifySchedule(): void {
  if (g.__crmNotifyTimer || process.env.CRM_NOTIFICATIONS === '0') return;
  g.__crmNotifyTimer = setInterval(() => void notifyNow(), 60_000);
  g.__crmNotifyTimer.unref?.();
  setTimeout(() => void notifyNow(), 15_000).unref?.();
}
