import { getDb } from '@crm/db';
import { emailReady, type EmailRun } from './settings';
import { syncMailbox } from './imap';

/**
 * Reads the mailbox every 15 minutes while email is connected (Settings →
 * Email). One run at a time; "Sync now" shares the same lock. State lives on
 * globalThis because instrumentation and the app's routes load separate
 * copies of this module. CRM_EMAIL_SYNC=0 turns the timer off.
 */
const g = globalThis as typeof globalThis & {
  __crmEmailTimer?: ReturnType<typeof setInterval>;
  __crmEmailRun?: Promise<EmailRun | null>;
};

const EVERY_MS = 15 * 60_000;

export function emailSyncRunning(): boolean {
  return !!g.__crmEmailRun;
}

/** Run one sync now, or join the one already running. */
export function emailSyncNow(): Promise<EmailRun | null> {
  if (g.__crmEmailRun) return g.__crmEmailRun;
  const run = (async () => {
    try {
      const db = getDb();
      if (!emailReady(db)) return null;
      const secret = process.env.APP_SECRET ?? '';
      const r = await syncMailbox(db, secret);
      if (r.ok) {
        if (r.stored) console.log(`[email] ${r.stored} new emails, ${r.logged} touches logged`);
      } else console.error(`[email] sync failed: ${r.error}`);
      return r;
    } catch (err) {
      console.error('[email] sync error:', err);
      return null;
    } finally {
      g.__crmEmailRun = undefined;
    }
  })();
  g.__crmEmailRun = run;
  return run;
}

export function startEmailSchedule(): void {
  if (g.__crmEmailTimer || process.env.CRM_EMAIL_SYNC === '0') return;
  g.__crmEmailTimer = setInterval(() => void emailSyncNow(), EVERY_MS);
  g.__crmEmailTimer.unref?.();
  setTimeout(() => void emailSyncNow(), 90_000).unref?.();
}
