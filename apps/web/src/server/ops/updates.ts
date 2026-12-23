import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BRAND } from '@crm/brand';
import { APP_VERSION, compareVersions } from '@crm/db';
import {
  appCommit,
  installConfig,
  runMode,
  runPaths,
  updateStatus,
  type UpdateStatus,
} from './runtime';

/**
 * Checking GitHub for a newer release, and starting `crmctl update`, which
 * downloads and builds it next to the running one, switches over, checks the
 * new version's health, and switches back (code and database) if it fails.
 */
export interface UpdateCheck {
  checkedAt: string;
  channel: string;
  latest: { ref: string; sha: string; version: string | null } | null;
  available: boolean;
  error: string | null;
}

const g = globalThis as typeof globalThis & { __crmUpdateCheck?: UpdateCheck };
const CACHE_MS = 30 * 60 * 1000;

export async function gh<T>(path: string): Promise<T | null> {
  const res = await fetch(`https://api.github.com/repos/${BRAND.repo}/${path}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': BRAND.slug },
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return (await res.json()) as T;
}

const SEMVER = /^v?\d+\.\d+\.\d+$/;

export async function checkForUpdate(force = false): Promise<UpdateCheck> {
  const cached = g.__crmUpdateCheck;
  if (!force && cached && Date.now() - new Date(cached.checkedAt).getTime() < CACHE_MS) {
    return cached;
  }
  const channel = runMode() === 'app' ? 'release' : installConfig().channel;
  const result: UpdateCheck = {
    checkedAt: new Date().toISOString(),
    channel,
    latest: null,
    available: false,
    error: null,
  };
  try {
    let ref: string | null = channel === 'release' ? null : channel;
    if (!ref) {
      const latest = await gh<{ tag_name?: string }>('releases/latest');
      ref = latest?.tag_name ?? null;
      if (!ref) {
        const tags = (await gh<{ name: string }[]>('tags?per_page=100')) ?? [];
        ref =
          tags
            .map((t) => t.name)
            .filter((t) => SEMVER.test(t))
            .sort((a, b) => compareVersions(b, a))[0] ?? 'main';
      }
    }
    const commit = await gh<{ sha: string }>(`commits/${encodeURIComponent(ref)}`);
    if (!commit) throw new Error(`"${ref}" wasn't found on GitHub`);
    const version = SEMVER.test(ref) ? ref.replace(/^v/, '') : null;
    result.latest = { ref, sha: commit.sha, version };
    const mine = appCommit();
    // A release is newer by its version number; a branch by its commit.
    result.available = version
      ? compareVersions(version, APP_VERSION) > 0
      : !!mine && mine !== commit.sha;
  } catch (err) {
    result.error = (err as Error).message;
  }
  g.__crmUpdateCheck = result;
  return result;
}

export function canUpdateInPlace(): { ok: boolean; reason: string | null } {
  if (runMode() === 'app') {
    if (updateStatus()?.state === 'running') {
      return { ok: false, reason: 'An update is already running.' };
    }
    return { ok: true, reason: null };
  }
  if (runMode() !== 'mac') {
    return {
      ok: false,
      reason:
        runMode() === 'docker'
          ? 'Running in Docker: update with `docker compose pull && docker compose up -d`.'
          : 'Not installed with the Mac installer: update with `git pull && pnpm install && pnpm build`, then restart.',
    };
  }
  const p = runPaths();
  if (!p.crmctl || !existsSync(p.crmctl) || !existsSync(p.node)) {
    return { ok: false, reason: 'The installer’s files are missing. Run the installer again.' };
  }
  if (updateStatus()?.state === 'running')
    return { ok: false, reason: 'An update is already running.' };
  return { ok: true, reason: null };
}

/**
 * Start `crmctl update` in its own process group, so it keeps going while it
 * stops and restarts this server. Also how to go to an older version.
 */
export function startUpdate(to: { ref: string; version?: string | null }): void {
  const p = runPaths();
  const { ref } = to;
  // Written now, so the page doesn't show the last update's result as this one's.
  mkdirSync(dirname(p.updateStatus), { recursive: true });
  writeFileSync(
    p.updateStatus,
    JSON.stringify({
      state: 'running',
      step: 'Starting…',
      from: { version: APP_VERSION, ref: '', sha: appCommit() ?? '' },
      to: { ref, sha: '', version: to.version ?? undefined },
      startedAt: new Date().toISOString(),
    } satisfies UpdateStatus),
  );
  if (runMode() === 'app') {
    // The Mac app watches for this, then downloads, checks and installs the
    // new version itself (it has to replace its own bundle).
    mkdirSync(dirname(p.updateRequest), { recursive: true });
    writeFileSync(p.updateRequest, JSON.stringify({ ref, at: new Date().toISOString() }));
    return;
  }
  mkdirSync(dirname(p.updateLog), { recursive: true });
  const out = openSync(p.updateLog, 'a');
  const args = [p.crmctl!, 'update', '--quiet', '--ref', ref];
  const child = spawn(p.node, args, {
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...process.env },
    cwd: p.install ?? undefined,
  });
  child.unref();
  closeSync(out);
}
