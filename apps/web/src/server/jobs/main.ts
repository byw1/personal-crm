/**
 * The jobs process: email sync, backups, notifications, the nightly pass,
 * rules and webhooks, away from the process that answers taps. SQLite and
 * mail parsing work in one go, so inside the web server every page would wait
 * for them.
 *
 * `scripts/build-jobs.mjs` bundles this file to `.next/jobs/jobs.mjs`, and the
 * web server starts it (host.ts). It opens the database through `getDb()`
 * like everything else, and lives exactly as long as the web server.
 */
import { closeDb, ensureAppSecret } from '@crm/db';
import { installErrorHook } from '../ops/errors';
import { exclusive } from '../ops/backup-runner';
import { JOBS, startSchedules } from './tasks';
import type { FromJobs, ToJobs } from './protocol';

const tell = (m: FromJobs) =>
  new Promise<void>((resolve) => {
    if (process.connected) process.send!(m, () => resolve());
    else resolve();
  });

if (!process.send) {
  console.error('[jobs] The web server starts this process; it does nothing on its own.');
  process.exit(1);
}

// The web server is gone, however it went: so are we.
process.on('disconnect', () => process.exit(0));
// It also decides when we stop. A Ctrl+C in a terminal reaches both of us.
process.on('SIGINT', () => {});
process.on('SIGTERM', () => {});

installErrorHook((error) => void tell({ type: 'error', error }));
process.env.APP_SECRET ||= ensureAppSecret();

/** Longest a stop waits for work in hand. Everything here can be started again. */
const STOP_WAIT_MS = 10_000;
const active = new Set<Promise<void>>();

process.on('message', (m: ToJobs) => {
  if (m.type === 'ping') {
    void tell({ type: 'pong' });
  } else if (m.type === 'run') {
    const work = JOBS[m.job]()
      .then((result) => tell({ type: 'done', id: m.id, result }))
      .catch((err) => tell({ type: 'failed', id: m.id, error: (err as Error).message }))
      .finally(() => active.delete(work));
    active.add(work);
  } else if (m.type === 'stop') {
    const idle = Promise.all([exclusive(async () => {}), ...active]);
    const enough = new Promise((r) => setTimeout(r, STOP_WAIT_MS));
    void Promise.race([idle, enough]).finally(() => {
      closeDb();
      process.exit(0);
    });
  }
});

startSchedules();
void tell({ type: 'ready' });
