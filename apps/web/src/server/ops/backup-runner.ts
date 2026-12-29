import {
  backupConfig,
  backupHistory,
  getDb,
  isBackupDue,
  runBackup,
  type BackupKind,
} from '@crm/db';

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

/** Check every ten minutes whether tonight's backup is due. */
export function startBackupSchedule(): void {
  if (g.__crmBackupTimer || process.env.CRM_NIGHTLY_BACKUPS === '0') return;
  const tick = async () => {
    try {
      const db = getDb();
      const cfg = backupConfig(db);
      if (!cfg.enabled) return;
      const { lastOk, last } = backupHistory(db);
      if (!isBackupDue(lastOk ? new Date(lastOk.at) : null, cfg.hour)) return;
      // After a failure, retry hourly rather than every ten minutes.
      if (last && !last.ok && Date.now() - new Date(last.at).getTime() < 60 * 60 * 1000) return;
      const run = await exclusive(() => runBackup(db, 'nightly'));
      if (run.ok) console.log(`[backup] nightly backup written to ${run.file}`);
      else console.error(`[backup] nightly backup failed: ${run.error}`);
    } catch (err) {
      console.error('[backup] scheduler error:', err);
    }
  };
  g.__crmBackupTimer = setInterval(tick, 10 * 60 * 1000);
  g.__crmBackupTimer.unref?.();
  setTimeout(tick, 60 * 1000).unref?.();
}
