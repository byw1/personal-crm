/**
 * The background work, and the timers that start it. Runs in the jobs
 * process (main.ts), or inside the web server when there isn't one (host.ts).
 */
import type { BackupCheck, BackupRun } from '@crm/db';
import { emailSyncNow, startEmailSchedule } from '../email/runner';
import type { EmailRun } from '../email/settings';
import { notifyNow, startNotifySchedule } from '../notify/runner';
import { backupNow, checkNow, startBackupSchedule } from '../ops/backup-runner';
import { startNightlySchedule } from '../ops/nightly-runner';
import { platformNow, startPlatformSchedule } from '../platform/runner';

/** Jobs a page can ask for by name ("Sync now", "Back up now", …), and what each answers. */
export interface JobResults {
  email: EmailRun | null;
  notify: null;
  platform: null;
  backup: BackupRun;
  backupCheck: BackupCheck;
}

export type JobName = keyof JobResults;

export const JOBS: { [K in JobName]: () => Promise<JobResults[K]> } = {
  email: () => emailSyncNow(),
  notify: () => notifyNow().then(() => null),
  platform: () => platformNow().then(() => null),
  backup: () => backupNow('manual'),
  backupCheck: () => checkNow(),
};

/** The answer when the jobs process dies halfway, in the shape the page expects. */
export const JOB_FAILED: { [K in JobName]: (error: string) => JobResults[K] } = {
  email: (error) => ({
    at: new Date().toISOString(),
    ok: false,
    error,
    seen: 0,
    stored: 0,
    logged: 0,
    jobChanges: 0,
  }),
  notify: () => null,
  platform: () => null,
  backup: (error) => ({ kind: 'manual', ok: false, at: new Date().toISOString(), error }),
  backupCheck: (error) => ({
    at: new Date().toISOString(),
    ok: false,
    places: [{ place: 'main', dir: '', ok: false, error }],
  }),
};

export function startSchedules(): void {
  // Nightly backups to the folder picked in Settings → Backups.
  startBackupSchedule();
  // The morning digest, reminders and birthdays (Settings → Notifications).
  startNotifySchedule();
  // The daily loop's nightly pass: tidy-up, open loops, evening out (Settings → Daily loop).
  startNightlySchedule();
  // Rules and webhooks (Rules page, Settings → Integrations).
  startPlatformSchedule();
  // Email auto-log, when a mailbox is connected (Settings → Email).
  startEmailSchedule();
}
