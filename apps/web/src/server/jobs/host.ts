/**
 * The web server's side of the jobs process (main.ts): starts it, restarts it
 * when it dies, asks it to run something now, and stops it while the database
 * file is being swapped.
 *
 * It is a child of the web server rather than a service of its own, so the
 * Mac app, the Mac service, Docker and `pnpm start` all get it without
 * knowing about it, and it can't outlive the server.
 *
 * CRM_JOBS picks where the work runs: `process` (the default for a built
 * app), `inline` for inside the web server (what `pnpm dev` does), or `off`
 * for no timers at all. State lives on globalThis because instrumentation and
 * the app's routes load separate copies of this module.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import { recordError } from '../ops/errors';
import { JOB_FAILED, JOBS, startSchedules, type JobName, type JobResults } from './tasks';
import type { FromJobs, ToJobs } from './protocol';

export type JobsMode = 'process' | 'inline' | 'off';

interface Waiting {
  job: JobName;
  child: ChildProcess;
  resolve: (result: never) => void;
}

interface Host {
  mode: JobsMode;
  script: string;
  child: ChildProcess | null;
  startedAt: number;
  restarts: number;
  /** How many things need the process gone right now (a restore). */
  holds: number;
  backoff: number;
  retry?: ReturnType<typeof setTimeout>;
  watchdog?: ReturnType<typeof setInterval>;
  lastHeard: number;
  nextId: number;
  waiting: Map<number, Waiting>;
}

const g = globalThis as typeof globalThis & { __crmJobs?: Host };

const PING_MS = 60_000;
/** Silent this long means stuck: a big first email sync stays well under it. */
const STUCK_MS = 10 * 60_000;
const MAX_BACKOFF_MS = 60_000;
/** Longer than the process gives its own work to finish. */
const STOP_MS = 15_000;

/** The built bundle, from the repository root (`next start apps/web`) or from apps/web. */
function findScript(): string | null {
  const file = join('.next', 'jobs', 'jobs.mjs');
  return (
    [join(process.cwd(), 'apps', 'web', file), join(process.cwd(), file)].find((f) =>
      existsSync(f),
    ) ?? null
  );
}

/** Start background work. Called once, when the web server starts. */
export function startJobs(script = findScript(), wanted = process.env.CRM_JOBS): void {
  if (g.__crmJobs) return;
  let mode: JobsMode = 'process';
  if (wanted === 'off' || wanted === 'inline') mode = wanted;
  // `next dev` rebuilds the code but not the bundle, which would be out of date.
  else if (process.env.NODE_ENV === 'development' || !script) mode = 'inline';
  const host: Host = {
    mode,
    script: script ?? '',
    child: null,
    startedAt: 0,
    restarts: 0,
    holds: 0,
    backoff: 1000,
    lastHeard: 0,
    nextId: 1,
    waiting: new Map(),
  };
  g.__crmJobs = host;
  if (mode === 'inline') startSchedules();
  if (mode !== 'process') return;
  launch(host);
  host.watchdog = setInterval(() => {
    if (!host.child) return;
    if (Date.now() - host.lastHeard > STUCK_MS) {
      console.error('[jobs] stopped answering; restarting it');
      host.child.kill('SIGKILL');
    } else send(host.child, { type: 'ping' });
  }, PING_MS);
  host.watchdog.unref?.();
  // Leave nothing holding the database: updates and restores swap its file as
  // soon as this process has exited.
  process.on('exit', () => host.child?.kill('SIGKILL'));
}

function send(child: ChildProcess, m: ToJobs): void {
  // A child that just died: its exit handler deals with whoever is waiting.
  if (child.connected) child.send(m, () => {});
}

function launch(host: Host): void {
  if (host.child || host.holds) return;
  clearTimeout(host.retry);
  const child = fork(host.script, [], {
    env: process.env,
    execArgv: [],
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  host.child = child;
  host.startedAt = host.lastHeard = Date.now();
  try {
    // When the machine is busy, taps go first.
    if (child.pid) setPriority(child.pid, 10);
  } catch {
    /* not allowed here: it still works, just not as politely */
  }
  child.on('message', (m: FromJobs) => {
    host.lastHeard = Date.now();
    if (m.type === 'error') recordError(m.error);
    else if (m.type === 'done') settle(host, m.id, () => m.result);
    else if (m.type === 'failed') settle(host, m.id, (job) => JOB_FAILED[job](m.error));
  });
  let gone = false;
  const ended = (why: string) => {
    if (gone) return;
    gone = true;
    if (host.child === child) host.child = null;
    for (const [id, w] of host.waiting) {
      if (w.child !== child) continue;
      settle(host, id, (job) => JOB_FAILED[job]('The background work stopped. Try again.'));
    }
    if (host.holds) return;
    if (Date.now() - host.startedAt > MAX_BACKOFF_MS) host.backoff = 1000;
    host.restarts++;
    console.error(
      `[jobs] background process ended (${why}); restarting in ${host.backoff / 1000}s`,
    );
    host.retry = setTimeout(() => launch(host), host.backoff);
    host.retry.unref?.();
    host.backoff = Math.min(host.backoff * 2, MAX_BACKOFF_MS);
  };
  child.on('error', (err) => {
    // Also fires for a failed send, when the process is still there.
    if (child.pid === undefined) ended(err.message);
  });
  child.on('exit', (code, signal) => ended(String(signal ?? `code ${code}`)));
}

function settle(host: Host, id: number, result: (job: JobName) => unknown): void {
  const w = host.waiting.get(id);
  if (!w) return;
  host.waiting.delete(id);
  w.resolve(result(w.job) as never);
}

/**
 * Run a job now and wait for its answer. It runs in the jobs process, so it
 * shares that process's locks with the timers. Never rejects because the
 * process died: the answer then says it failed.
 */
export function runJob<K extends JobName>(job: K): Promise<JobResults[K]> {
  const host = g.__crmJobs;
  if (host?.mode !== 'process') return JOBS[job]();
  const child = host.child;
  if (!child?.connected)
    return Promise.resolve(
      JOB_FAILED[job]('Background work is restarting. Try again in a minute.'),
    );
  return new Promise((resolve) => {
    const id = host.nextId++;
    host.waiting.set(id, { job, child, resolve });
    send(child, { type: 'run', id, job });
  });
}

/**
 * Run `fn` with the jobs process stopped, so nothing else has the database
 * open, then start it again. For swapping the database file (a restore).
 */
export async function withJobsStopped<T>(fn: () => Promise<T>): Promise<T> {
  const host = g.__crmJobs;
  if (host?.mode !== 'process') return fn();
  host.holds++;
  try {
    clearTimeout(host.retry);
    const child = host.child;
    if (child) {
      await new Promise<void>((resolve) => {
        const kill = setTimeout(() => child.kill('SIGKILL'), STOP_MS);
        child.once('exit', () => {
          clearTimeout(kill);
          resolve();
        });
        send(child, { type: 'stop' });
      });
    }
    return await fn();
  } finally {
    host.holds--;
    launch(host);
  }
}

export interface JobsStatus {
  mode: JobsMode;
  running: boolean;
  pid: number | null;
  restarts: number;
  since: string | null;
}

/** For Settings → Status. */
export function jobsStatus(): JobsStatus {
  const host = g.__crmJobs;
  if (host?.mode !== 'process')
    return {
      mode: host?.mode ?? 'off',
      running: host?.mode === 'inline',
      pid: null,
      restarts: 0,
      since: null,
    };
  return {
    mode: 'process',
    running: !!host.child?.connected,
    pid: host.child?.pid ?? null,
    restarts: host.restarts,
    since: host.child ? new Date(host.startedAt).toISOString() : null,
  };
}
