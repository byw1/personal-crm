/**
 * The background work, and the timers that start it. Runs in the jobs
 * process (main.ts), or inside the web server when there isn't one (host.ts).
 */
import { getDb, type BackupCheck, type BackupRun } from '@crm/db';
import { emailSyncNow, startEmailSchedule } from '../email/runner';
import type { EmailRun } from '../email/settings';
import { googleSyncNow, startGoogleSchedule } from '../google/runner';
import type { GoogleRun } from '../google/settings';
import { notifyNow, startNotifySchedule } from '../notify/runner';
import { loadRegion } from '../model/region';
import { backupNow, checkNow, startBackupSchedule } from '../ops/backup-runner';
import { startNightlySchedule } from '../ops/nightly-runner';
import { platformNow, startPlatformSchedule } from '../platform/runner';

/** Jobs a page can ask for by name ("Sync now", "Back up now", …), and what each answers. */
export interface JobResults {
  email: EmailRun | null;
  google: GoogleRun;
  notify: null;
  platform: null;
  backup: BackupRun;
  backupCheck: BackupCheck;
  /** Not work, news: the country changed, so dates and phone numbers do too. */
  region: null;
}

export type JobName = keyof JobResults;

export const JOBS: { [K in JobName]: () => Promise<JobResults[K]> } = {
  email: () => emailSyncNow(),
  google: () => googleSyncNow(),
  notify: () => notifyNow().then(() => null),
  platform: () => platformNow().then(() => null),
  backup: () => backupNow('manual'),
  backupCheck: () => checkNow(),
  region: async () => {
    loadRegion(getDb());
    return null;
  },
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
  google: (error) => ({
    at: new Date().toISOString(),
    ok: false,
    error,
    seen: 0,
    added: 0,
    filled: 0,
    pending: 0,
  }),
  notify: () => null,
  platform: () => null,
  region: () => null,
  backup: (error) => ({ kind: 'manual', ok: false, at: new Date().toISOString(), error }),
  backupCheck: (error) => ({
    at: new Date().toISOString(),
    ok: false,
    places: [{ place: 'main', dir: '', ok: false, error }],
  }),
};

export function startSchedules(): void {
  // The digest and reminders write dates the way Settings → Region & display says.
  loadRegion(getDb());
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
  // Google Contacts, when it's connected (Settings → Google Contacts).
  startGoogleSchedule();
}
