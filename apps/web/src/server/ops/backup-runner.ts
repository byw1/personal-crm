import {
  backupConfig,
  backupHistory,
  checkBackups,
  getDb,
  isBackupCheckDue,
  isBackupDue,
  listBackups,
  runBackup,
  type BackupKind,
  type Database,
} from '@crm/db';
import { createNotification } from '../notify/engine';
import { loadNotifySettings } from '../notify/settings';
import { backupHealth } from './backup-health';

/**
 * Runs backups one at a time (the nightly timer and "Back up now" share this
 * lock), and the nightly timer itself. Restores run in the web server with the
 * jobs process stopped (server/jobs/host.ts), and take turns the same way. State lives on globalThis
 * because instrumentation and the app's routes load separate copies of this
 * module.
 */
const g = globalThis as typeof globalThis & {
  __crmBackupChain?: Promise<unknown>;
  __crmBackupTimer?: ReturnType<typeof setInterval>;
};

export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const prev = g.__crmBackupChain ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  g.__crmBackupChain = next.catch(() => {});
  return next;
}

export const backupNow = (kind: BackupKind = 'manual') => exclusive(() => runBackup(getDb(), kind));

/** Restore the newest backups somewhere harmless, now. */
export const checkNow = () => exclusive(() => checkBackups(getDb()));

/**
 * Tell the person when backups need them: a failed test restore, two missed
 * nights, or a second folder that stopped getting copies. Once a week while it
 * lasts, because a daily one gets ignored.
 */
export function warnAboutBackups(db: Database, now = new Date()): void {
  const cfg = backupConfig(db);
  const hist = backupHistory(db);
  const { health, text } = backupHealth(hist.lastOk, hist.last, cfg.enabled, {
    ...hist,
    secondDir: cfg.secondDir,
  });
  if (health !== 'bad') return;
  // One failed try is retried within the hour; wait for a missed night.
  const lastGood = hist.lastOk ? now.getTime() - new Date(hist.lastOk.at).getTime() : Infinity;
  if (hist.last && !hist.last.ok && lastGood < 30 * 3_600_000) return;
  createNotification(db, loadNotifySettings(db), {
    kind: 'backup',
    title: 'Your backups need a look',
    body: text,
    url: '/settings/backups',
    dedupeKey: `backup:${Math.floor(now.getTime() / (7 * 24 * 3_600_000))}`,
    now,
  });
}

/** Check every ten minutes whether tonight's backup, or this week's test restore, is due. */
export function startBackupSchedule(): void {
  if (g.__crmBackupTimer || process.env.CRM_NIGHTLY_BACKUPS === '0') return;
  const tick = async () => {
    try {
      const db = getDb();
      const cfg = backupConfig(db);
      if (!cfg.enabled) return;
      const { lastOk, last, check } = backupHistory(db);
      // After a failure, retry hourly rather than every ten minutes.
      const resting = last && !last.ok && Date.now() - new Date(last.at).getTime() < 60 * 60 * 1000;
      if (isBackupDue(lastOk ? new Date(lastOk.at) : null, cfg.hour) && !resting) {
        const run = await exclusive(() => runBackup(getDb(), 'nightly'));
        if (run.ok) console.log(`[backup] nightly backup written to ${run.file}`);
        else console.error(`[backup] nightly backup failed: ${run.error}`);
        if (run.second && !run.second.ok) {
          console.error(`[backup] the second copy failed: ${run.second.error}`);
        }
      }
      if (isBackupCheckDue(check) && listBackups(cfg.dir).length > 0) {
        const result = await checkNow();
        for (const p of result.places) {
          if (p.ok) console.log(`[backup] test restore passed: ${p.file} (${p.people} people)`);
          else console.error(`[backup] test restore failed: ${p.error}`);
        }
      }
      warnAboutBackups(getDb());
    } catch (err) {
      console.error('[backup] scheduler error:', err);
    }
  };
  g.__crmBackupTimer = setInterval(tick, 10 * 60 * 1000);
  g.__crmBackupTimer.unref?.();
  setTimeout(tick, 60 * 1000).unref?.();
}
