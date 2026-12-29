import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobsStatus, runJob, startJobs, withJobsStopped } from '../src/server/jobs/host';
import { recentErrors } from '../src/server/ops/errors';

const dir = mkdtempSync(join(tmpdir(), 'crm-jobs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Stands in for the built jobs process: same messages, no database. */
const script = join(dir, 'jobs.mjs');
writeFileSync(
  script,
  `process.on('disconnect', () => process.exit(0));
   process.on('message', (m) => {
     if (m.type === 'stop') process.exit(0);
     if (m.type !== 'run') return;
     if (m.job === 'email') process.kill(process.pid, 'SIGKILL');
     else if (m.job === 'platform') process.send({ type: 'failed', id: m.id, error: 'nope' });
     else process.send({ type: 'done', id: m.id, result: { ok: true, pid: process.pid } });
   });
   process.send({ type: 'error', error: { at: '2026-12-25T00:00:00Z', message: 'from jobs' } });`,
);

const g = globalThis as { __crmJobs?: { child: { kill(s: string): void } | null; holds: number } };
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 25));
  expect(ok()).toBe(true);
};

afterEach(() => {
  if (g.__crmJobs) {
    g.__crmJobs.holds = 1; // Don't start another.
    g.__crmJobs.child?.kill('SIGKILL');
  }
  delete g.__crmJobs;
});

describe('the jobs process', () => {
  it('runs a job elsewhere and passes on its answer and its errors', async () => {
    startJobs(script, 'process');
    const run = (await runJob('backup')) as unknown as { ok: boolean; pid: number };
    expect(run.ok).toBe(true);
    expect(run.pid).not.toBe(process.pid);
    expect(run.pid).toBe(jobsStatus().pid);
    expect(await runJob('platform')).toBeNull();
    expect(recentErrors().some((e) => e.message === 'from jobs')).toBe(true);
  });

  it('answers with a failure when it dies halfway, then starts again', async () => {
    startJobs(script, 'process');
    const first = jobsStatus().pid;
    const run = await runJob('email');
    expect(run).toMatchObject({ ok: false, error: expect.stringMatching(/stopped/) });
    expect(jobsStatus().running).toBe(false);
    await until(() => jobsStatus().running);
    expect(jobsStatus().pid).not.toBe(first);
    expect(jobsStatus().restarts).toBe(1);
  });

  it('is gone while the database file is swapped, and back afterwards', async () => {
    startJobs(script, 'process');
    const { pid } = jobsStatus();
    const alive = () => {
      try {
        process.kill(pid!, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive()).toBe(true);
    const result = await withJobsStopped(async () => {
      expect(alive()).toBe(false);
      return 'swapped';
    });
    expect(result).toBe('swapped');
    expect(jobsStatus().running).toBe(true);
    expect(jobsStatus().restarts).toBe(0);
    await expect(withJobsStopped(() => Promise.reject(new Error('bad file')))).rejects.toThrow(
      'bad file',
    );
    expect(jobsStatus().running).toBe(true);
  });

  it('starts nothing when switched off', async () => {
    startJobs(script, 'off');
    expect(jobsStatus()).toMatchObject({ mode: 'off', running: false, pid: null });
    expect(await withJobsStopped(async () => 1)).toBe(1);
  });
});
