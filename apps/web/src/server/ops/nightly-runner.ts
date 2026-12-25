import { getDb } from '@crm/db';
import { todayIn } from '@crm/core';
import { lastNightly, nightlyPass } from '../model/nightly';

/**
 * Runs the daily loop's nightly pass once a day, after 3 a.m. server time
 * (the Mac mini's), checking every ten minutes. State lives on globalThis
 * because instrumentation and the app's routes load separate copies.
 * CRM_NIGHTLY=0 turns it off.
 */
const g = globalThis as typeof globalThis & {
  __crmNightlyTimer?: ReturnType<typeof setInterval>;
  __crmNightlyBusy?: boolean;
};

export function nightlyNow(force = false): void {
  if (g.__crmNightlyBusy) return;
  g.__crmNightlyBusy = true;
  try {
    const db = getDb();
    const now = new Date();
    const today = todayIn();
    const last = lastNightly(db);
    if (!force && (now.getHours() < 3 || last?.day === today)) return;
    nightlyPass(db, now, today);
  } catch (err) {
    console.error('[nightly] pass failed:', err);
  } finally {
    g.__crmNightlyBusy = false;
  }
}

export function startNightlySchedule(): void {
  if (g.__crmNightlyTimer || process.env.CRM_NIGHTLY === '0') return;
  g.__crmNightlyTimer = setInterval(() => nightlyNow(), 10 * 60_000);
  g.__crmNightlyTimer.unref?.();
  setTimeout(() => nightlyNow(), 60_000).unref?.();
}
