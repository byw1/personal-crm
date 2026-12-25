import { getDb, getSetting, pruneRecoveryCodes, setSetting, type Database } from '@crm/db';
import { pruneSecurity } from '../model/security-log';
import { eventJson, eventsAfter, latestEventSeq, pruneEvents } from './events';
import { isVisibleEvent } from './private';
import { runRulesForEvent } from './rules';
import { enqueueEvent, pruneDeliveries, sendDueDeliveries, type Fetch } from './webhooks';

/**
 * The background loop for rules and webhooks: every few seconds, read new
 * events, run rules on them, queue webhook sends, then send what's due.
 * The cursor lives in `app_settings` so a restart picks up where it left off.
 */

const CURSOR_KEY = 'platform.event_cursor';
const PRUNE_KEY = 'platform.pruned_at';

export function eventCursor(db: Database): number {
  const v = getSetting<number>(db, CURSOR_KEY);
  if (typeof v === 'number') return v;
  // First run: start from now, not from history.
  const latest = latestEventSeq(db);
  setSetting(db, CURSOR_KEY, latest);
  return latest;
}

/** Handle new events. Returns how many were processed. */
export function processEvents(db: Database, now = new Date(), batch = 200): number {
  let cursor = eventCursor(db);
  let done = 0;
  for (;;) {
    const list = eventsAfter(db, cursor, batch);
    if (!list.length) break;
    for (const e of list) {
      try {
        runRulesForEvent(db, e, now);
      } catch (err) {
        console.error('[rules] failed on event', e.seq, err);
      }
      try {
        if (isVisibleEvent(db, e)) enqueueEvent(db, eventJson(db, e), now);
      } catch (err) {
        console.error('[webhooks] could not queue event', e.seq, err);
      }
      cursor = e.seq;
      setSetting(db, CURSOR_KEY, cursor);
      done++;
    }
    if (list.length < batch) break;
  }
  return done;
}

export async function platformTick(db: Database, fetchFn: Fetch, now = new Date()): Promise<void> {
  processEvents(db, now);
  await sendDueDeliveries(db, fetchFn, now);
  const last = getSetting<number>(db, PRUNE_KEY) ?? 0;
  if (now.getTime() - last > 3_600_000) {
    pruneEvents(db, now.getTime());
    pruneDeliveries(db, now.getTime());
    pruneSecurity(db, now.getTime());
    pruneRecoveryCodes(db, now);
    setSetting(db, PRUNE_KEY, now.getTime());
  }
}

const g = globalThis as typeof globalThis & {
  __crmPlatformTimer?: ReturnType<typeof setInterval>;
  __crmPlatformBusy?: boolean;
};

export async function platformNow(): Promise<void> {
  if (g.__crmPlatformBusy) return;
  g.__crmPlatformBusy = true;
  try {
    await platformTick(getDb(), fetch);
  } catch (err) {
    console.error('[platform] tick failed:', err);
  } finally {
    g.__crmPlatformBusy = false;
  }
}

/** Every 3 seconds, from instrumentation. CRM_RULES=0 turns it off. */
export function startPlatformSchedule(): void {
  if (g.__crmPlatformTimer || process.env.CRM_RULES === '0') return;
  g.__crmPlatformTimer = setInterval(() => void platformNow(), 3_000);
  g.__crmPlatformTimer.unref?.();
}
