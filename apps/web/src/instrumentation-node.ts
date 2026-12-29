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

// Email sync, Google Contacts, backups, notifications, the nightly pass, rules
// and webhooks, in a process of their own so they never hold up a page.
startJobs();
