import { getDb } from '@crm/db';
import { googleState, type GoogleRun } from './settings';
import { syncGoogle } from './sync';

/**
 * Reads Google Contacts every hour while it's connected (Settings → Google
 * Contacts). One run at a time; "Sync now" shares the lock. State lives on
 * globalThis because instrumentation and the app's routes load separate
 * copies of this module. CRM_GOOGLE_SYNC=0 turns the timer off.
 */
const g = globalThis as typeof globalThis & {
  __crmGoogleTimer?: ReturnType<typeof setInterval>;
  __crmGoogleRun?: Promise<GoogleRun>;
};

const EVERY_MS = 60 * 60_000;

/** Run one sync now, or join the one already running. */
export function googleSyncNow(): Promise<GoogleRun> {
  g.__crmGoogleRun ??= syncGoogle(getDb(), process.env.APP_SECRET ?? '').finally(() => {
    g.__crmGoogleRun = undefined;
  });
  return g.__crmGoogleRun;
}

async function tick(): Promise<void> {
  try {
    const s = googleState(getDb());
    if (!s.connected || s.expired) return;
    const r = await googleSyncNow();
    if (!r.ok) console.error(`[google] sync failed: ${r.error}`);
    else if (r.added || r.filled) console.log(`[google] ${r.added} added, ${r.filled} filled in`);
  } catch (err) {
    console.error('[google] sync error:', err);
  }
}

export function startGoogleSchedule(): void {
  if (g.__crmGoogleTimer || process.env.CRM_GOOGLE_SYNC === '0') return;
  g.__crmGoogleTimer = setInterval(() => void tick(), EVERY_MS);
  g.__crmGoogleTimer.unref?.();
  setTimeout(() => void tick(), 2 * 60_000).unref?.();
}
