/**
 * Node-only start-up work. Lives in its own file so that the edge build of
 * instrumentation never sees @crm/db or better-sqlite3 (`next dev` compiles
 * instrumentation for both runtimes and fails on `fs` otherwise).
 */
import { installErrorHook } from './server/ops/errors';
import { startJobs } from './server/jobs/host';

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
// anything here writes one.
try {
  const [{ getDb }, { loadRegion }] = await Promise.all([
    import('@crm/db'),
    import('./server/model/region'),
  ]);
  loadRegion(getDb());
} catch (err) {
  console.error('[crm] could not read the region setting:', err);
}

// Email sync, Google Contacts, backups, notifications, the nightly pass, rules
// and webhooks, in a process of their own so they never hold up a page.
startJobs();
