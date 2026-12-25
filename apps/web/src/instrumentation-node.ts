/**
 * Node-only start-up work. Lives in its own file so that the edge build of
 * instrumentation never sees @crm/db or better-sqlite3 (`next dev` compiles
 * instrumentation for both runtimes and fails on `fs` otherwise).
 */
import { installErrorHook } from './server/ops/errors';
import { startBackupSchedule } from './server/ops/backup-runner';
import { startNotifySchedule } from './server/notify/runner';
import { startNightlySchedule } from './server/ops/nightly-runner';
import { startEmailSchedule } from './server/email/runner';

// Keep recent errors for Settings → Status.
installErrorHook();

// With no APP_SECRET set, generate one and keep it in the database, so
// there is nothing to configure.
if (!process.env.APP_SECRET) {
  try {
    const { ensureAppSecret } = await import('@crm/db');
    process.env.APP_SECRET = ensureAppSecret();
  } catch (err) {
    console.error('[crm] could not initialize APP_SECRET from the database:', err);
  }
}

// The country's dates and phone numbers (Settings → Region & display), before
// any schedule below writes one.
try {
  const [{ getDb }, { loadRegion }] = await Promise.all([
    import('@crm/db'),
    import('./server/model/region'),
  ]);
  loadRegion(getDb());
} catch (err) {
  console.error('[crm] could not read the region setting:', err);
}

// Nightly backups to the folder picked in Settings → Backups.
startBackupSchedule();

// The morning digest, reminders and birthdays (Settings → Notifications).
startNotifySchedule();

// The daily loop's nightly pass: tidy-up, open loops, evening out (Settings → Daily loop).
startNightlySchedule();

// Rules and webhooks (Rules page, Settings → Integrations).
const { startPlatformSchedule } = await import('./server/platform/runner');
startPlatformSchedule();

// Email auto-log, when a mailbox is connected (Settings → Email).
startEmailSchedule();
