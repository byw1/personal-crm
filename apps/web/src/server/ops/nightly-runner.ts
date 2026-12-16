import { getDb } from '@crm/db';
import { todayIn } from '@crm/core';
import { ensureAppSecret, type Database } from '@crm/db';
import { anthropicComplete, type Complete } from '../ai/client';
import { aiReady, getAiSettings, readApiKey } from '../ai/settings';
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

export async function nightlyNow(force = false): Promise<void> {
  if (g.__crmNightlyBusy) return;
  g.__crmNightlyBusy = true;
  try {
    const db = getDb();
    const now = new Date();
    const today = todayIn();
    const last = lastNightly(db);
    if (!force && (now.getHours() < 3 || last?.day === today)) return;
    const complete = loopsCompleter(db);
    await nightlyPass(db, now, today, complete);
  } catch (err) {
    console.error('[nightly] pass failed:', err);
  } finally {
    g.__crmNightlyBusy = false;
  }
}

/** Claude for the open-loops pass, when that feature is on (same gate as completerFor). */
function loopsCompleter(db: Database): Complete | null {
  if (!aiReady(db, 'loops')) return null;
  const key = readApiKey(db, process.env.APP_SECRET || ensureAppSecret());
  return key ? anthropicComplete(key, getAiSettings(db).model) : null;
}

export function startNightlySchedule(): void {
  if (g.__crmNightlyTimer || process.env.CRM_NIGHTLY === '0') return;
  g.__crmNightlyTimer = setInterval(() => void nightlyNow(), 10 * 60_000);
  g.__crmNightlyTimer.unref?.();
  setTimeout(() => void nightlyNow(), 60_000).unref?.();
}
