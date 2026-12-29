#!/usr/bin/env node
// crmctl: installs, runs, updates and rolls back the CRM on a Mac mini.
//
//   crmctl install [--ref <tag|branch>] [--agent] [--port 3100] [--yes] [--no-open]
//   crmctl run                    the supervisor launchd starts (don't run by hand)
//   crmctl update [--ref <ref>]   download, build, switch, health-check, roll back on failure
//   crmctl versions               every release, and which one this is
//   crmctl use <version>          move to that release, newer or older, keeping your data
//   crmctl rollback               go back to the previous release, keeping your data
//   crmctl status | restart | start | stop | open | logs | uninstall
//
// Built-ins only: it runs before `pnpm install`, from the Node the installer
// downloaded, so it can't depend on anything in node_modules.
//
// Layout (nothing here is data; the data folder is separate and untouched):
//   <install>/node/                 Node 22, ours, so a Homebrew upgrade can't break the app
//   <install>/releases/<v>-<sha>/   one folder per downloaded release, built in place
//   <install>/current, previous     symlinks to releases
//   <install>/config.json           port, mDNS name, update channel
//   <data>/run/state.json           what the supervisor is doing (Settings reads it)
//   <data>/run/maintenance          while present, the app is stopped (updates use it)
//   <data>/update/status.json       the last update's progress and result
//   <data>/logs/crm.log             the app's output, timestamped and rotated

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, networkInterfaces, tmpdir, userInfo } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// ─── Constants that must not change with a rename (see packages/brand) ───────
const REPO = 'byw1/personal-crm';
const LABEL = 'com.personal-crm.server';
const DATA_DIR_NAME = 'personal-crm';
const INSTALL_DIR_NAME = 'personal-crm-app';
const DEFAULT_PORT = 3100;
const KEEP_RELEASES = 3;

const isMac = process.platform === 'darwin';
const HOME = process.env.HOME || homedir();
const here = dirname(fileURLToPath(import.meta.url));

const INSTALL = resolve(
  process.env.CRM_INSTALL_DIR ||
    (isMac
      ? join(HOME, 'Library', 'Application Support', INSTALL_DIR_NAME)
      : join(process.env.XDG_DATA_HOME || join(HOME, '.local', 'share'), INSTALL_DIR_NAME)),
);
const DATA = resolve(
  process.env.CRM_DATA_DIR ||
    (isMac
      ? join(HOME, 'Library', 'Application Support', DATA_DIR_NAME)
      : join(process.env.XDG_DATA_HOME || join(HOME, '.local', 'share'), DATA_DIR_NAME)),
);
const P = {
  releases: join(INSTALL, 'releases'),
  current: join(INSTALL, 'current'),
  previous: join(INSTALL, 'previous'),
  config: join(INSTALL, 'config.json'),
  run: join(DATA, 'run'),
  state: join(DATA, 'run', 'state.json'),
  maintenance: join(DATA, 'run', 'maintenance'),
  restart: join(DATA, 'run', 'restart'),
  logs: join(DATA, 'logs'),
  appLog: join(DATA, 'logs', 'crm.log'),
  supervisorLog: join(DATA, 'logs', 'supervisor.log'),
  update: join(DATA, 'update'),
  updateStatus: join(DATA, 'update', 'status.json'),
  updateLog: join(DATA, 'update', 'update.log'),
  updateLock: join(DATA, 'update', 'lock'),
  preUpdate: join(DATA, 'update', 'pre-update'),
  beforeRollback: join(DATA, 'update', 'before-rollback'),
  // Lets an older release undo a newer one's database changes, once.
  // Same file as packages/db/src/downgrade.ts.
  allowDowngrade: join(DATA, 'update', 'allow-downgrade.json'),
  db: join(DATA, 'crm.sqlite'),
};
const daemonPlist = `/Library/LaunchDaemons/${LABEL}.plist`;
const agentPlist = join(HOME, 'Library', 'LaunchAgents', `${LABEL}.plist`);

// ─── Small helpers ───────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (file, value) => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
};
const alive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};
const say = (line) => console.log(line);
const fail = (line, code = 1) => {
  console.error(`\n✗ ${line}`);
  process.exit(code);
};

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) out._.push(a);
    else if (a.includes('=')) out[a.slice(2, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

function config() {
  return {
    port: DEFAULT_PORT,
    host: '0.0.0.0',
    mdnsName: 'crm',
    channel: 'release',
    service: 'daemon',
    ...readJson(P.config, {}),
  };
}

function brandName(appDir) {
  const f = appDir && join(appDir, 'packages', 'brand', 'src', 'index.ts');
  try {
    return /name:\s*'([^']+)'/.exec(readFileSync(f, 'utf8'))?.[1] ?? 'Personal CRM';
  } catch {
    return 'Personal CRM';
  }
}

function releaseInfo(dir) {
  return dir ? readJson(join(dir, '.crm-release.json')) : null;
}
function currentDir() {
  try {
    return realpathSync(P.current);
  } catch {
    return null;
  }
}
function previousDir() {
  try {
    return realpathSync(P.previous);
  } catch {
    return null;
  }
}
function pointLink(link, target) {
  const tmp = `${link}.${process.pid}.tmp`;
  rmSync(tmp, { force: true });
  symlinkSync(target, tmp);
  renameSync(tmp, link); // atomic swap
}

/** Ask on the terminal, even when this script's stdin is a pipe (curl | bash). */
function ask(question, def = true, opts = {}) {
  if (opts.yes) return def;
  let fd;
  try {
    fd = openSync('/dev/tty', 'rs+');
  } catch {
    return def;
  }
  try {
    const hint = def ? '[Y/n]' : '[y/N]';
    writeFileSync(fd, `${question} ${hint} `);
    const buf = Buffer.alloc(256);
    const n = readSync(fd, buf, 0, 256, null);
    const answer = buf.subarray(0, n).toString().trim().toLowerCase();
    if (!answer) return def;
    return answer.startsWith('y');
  } catch {
    return def;
  } finally {
    closeSync(fd);
  }
}

function run(cmd, argv, opts = {}) {
  const res = spawnSync(cmd, argv, { stdio: 'inherit', ...opts });
  if (res.error) throw res.error;
  return res.status ?? 1;
}
function capture(cmd, argv, opts = {}) {
  const res = spawnSync(cmd, argv, { encoding: 'utf8', timeout: 15000, ...opts });
  return { code: res.status ?? 1, out: (res.stdout ?? '').trim(), err: (res.stderr ?? '').trim() };
}

/** pnpm through the corepack that ships with our Node, so nothing global is needed. */
function pnpm(argv, cwd, log) {
  const nodeBin = dirname(process.execPath);
  const corepack = [
    join(nodeBin, '..', 'lib', 'node_modules', 'corepack', 'dist', 'corepack.js'),
    join(nodeBin, 'node_modules', 'corepack', 'dist', 'corepack.js'),
  ].find(existsSync);
  const env = {
    ...process.env,
    PATH: `${nodeBin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    NEXT_TELEMETRY_DISABLED: '1',
    CI: '1',
  };
  const [cmd, full] = corepack ? [process.execPath, [corepack, 'pnpm', ...argv]] : ['pnpm', argv];
  const res = spawnSync(cmd, full, {
    cwd,
    env,
    stdio: log ? ['ignore', log, log] : 'inherit',
  });
  return res.status ?? 1;
}

// ─── Finding and downloading a release ───────────────────────────────────────
async function gh(path) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'crmctl' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub said ${res.status} for ${path}`);
  return res.json();
}

const semver = (t) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(t)?.slice(1).map(Number) ?? null;

/**
 * What "latest" means. The `release` channel takes the newest v1.2.3 tag
 * (falling back to main while there are no releases); any other channel is a
 * branch name to follow.
 */
async function resolveTarget(ref, channel) {
  let name = ref;
  if (!name && channel && channel !== 'release') name = channel;
  if (!name) {
    const latest = await gh('releases/latest');
    if (latest?.tag_name) name = latest.tag_name;
    else {
      const tags = ((await gh('tags?per_page=100')) ?? [])
        .map((t) => ({ t: t.name, v: semver(t.name) }))
        .filter((t) => t.v)
        .sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]);
      name = tags[0]?.t ?? 'main';
    }
  }
  const commit = await gh(`commits/${encodeURIComponent(name)}`);
  if (!commit?.sha) throw new Error(`Couldn't find "${name}" in ${REPO}.`);
  return { ref: name, sha: commit.sha };
}

async function download(target, dest) {
  mkdirSync(dest, { recursive: true });
  const url = `https://codeload.github.com/${REPO}/tar.gz/${target.sha}`;
  const res = await fetch(url, { headers: { 'user-agent': 'crmctl' } });
  if (!res.ok) throw new Error(`Download failed (${res.status}) from ${url}`);
  const tarball = join(tmpdir(), `crm-${target.sha}.tar.gz`);
  writeFileSync(tarball, Buffer.from(await res.arrayBuffer()));
  const code = run('tar', ['-xzf', tarball, '--strip-components=1', '-C', dest], {
    stdio: 'ignore',
  });
  rmSync(tarball, { force: true });
  if (code !== 0) throw new Error('Couldn’t unpack the download.');
}

/**
 * Download (or copy, with --from-dir) a release and build it, into its own
 * folder. Nothing that's running changes. Returns the folder.
 */
async function stage(target, { fromDir, log } = {}) {
  mkdirSync(P.releases, { recursive: true });
  const short = target.sha.slice(0, 7);
  const existing = readdirSync(P.releases).find(
    (d) => d.endsWith(`-${short}`) && releaseInfo(join(P.releases, d))?.built,
  );
  if (existing) return join(P.releases, existing);

  const tmp = join(P.releases, `.staging-${short}-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  if (fromDir) {
    mkdirSync(tmp, { recursive: true });
    run('cp', ['-R', `${resolve(fromDir)}/.`, tmp], { stdio: 'ignore' });
    for (const junk of ['node_modules', '.git', '.next', '.data']) {
      rmSync(join(tmp, junk), { recursive: true, force: true });
    }
    run('sh', ['-c', 'find . -name node_modules -type d -prune -exec rm -rf {} +'], {
      cwd: tmp,
      stdio: 'ignore',
    });
  } else {
    await download(target, tmp);
  }
  const version = readJson(join(tmp, 'package.json'), {}).version ?? '0.0.0';
  const progress = (line) => {
    if (log) writeFileSync(log, `${line}\n`, { flag: 'a' });
    else say(line);
  };
  const logFd = log ? openSync(log, 'a') : undefined;
  try {
    progress(`Installing dependencies for ${version} (${short})…`);
    if (pnpm(['install', '--frozen-lockfile'], tmp, logFd) !== 0) {
      throw new Error('Installing dependencies failed. See the update log.');
    }
    progress('Building…');
    if (pnpm(['build'], tmp, logFd) !== 0) throw new Error('The build failed. See the update log.');
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  } finally {
    if (logFd !== undefined) closeSync(logFd);
  }
  writeJson(join(tmp, '.crm-release.json'), {
    version,
    ref: target.ref,
    sha: target.sha,
    built: true,
    builtAt: new Date().toISOString(),
  });
  const dir = join(P.releases, `${version}-${short}`);
  rmSync(dir, { recursive: true, force: true });
  renameSync(tmp, dir);
  return dir;
}

function pruneReleases() {
  const keep = new Set([currentDir(), previousDir()].filter(Boolean));
  const dirs = readdirSync(P.releases)
    .map((d) => join(P.releases, d))
    .filter((d) => !keep.has(d) && !basename(d).startsWith('.'))
    .map((d) => ({ d, t: statSync(d).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { d } of dirs.slice(Math.max(0, KEEP_RELEASES - keep.size))) {
    rmSync(d, { recursive: true, force: true });
  }
}

// ─── Health and the supervisor's state ───────────────────────────────────────
async function health(port = config().port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(4000),
    });
    return await res.json();
  } catch {
    return null;
  }
}

async function waitHealthy(want, timeoutMs) {
  const until = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < until) {
    last = await health();
    if (
      last?.status === 'ok' &&
      last.database?.state === 'ok' &&
      (!want?.sha || last.commit === want.sha)
    ) {
      return { ok: true, health: last };
    }
    if (last?.status === 'locked') {
      return { ok: false, health: last, reason: 'it needs the recovery key for your data' };
    }
    const st = readJson(P.state);
    if (st?.state === 'blocked') return { ok: false, health: last, reason: st.message };
    await sleep(2000);
  }
  return { ok: false, health: last };
}

function supervisorRunning() {
  const st = readJson(P.state);
  return st && alive(st.pid) ? st : null;
}

/** Stop the app (not the supervisor) and wait until it has stopped. */
async function enterMaintenance(reason) {
  mkdirSync(P.run, { recursive: true });
  writeFileSync(P.maintenance, `${reason}\n${new Date().toISOString()}\n`);
  if (!supervisorRunning()) return;
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    if (readJson(P.state)?.state === 'maintenance') return;
    await sleep(500);
  }
  throw new Error('The app didn’t stop within a minute.');
}
function leaveMaintenance() {
  rmSync(P.maintenance, { force: true });
}

function tail(file, lines = 40) {
  try {
    const text = readFileSync(file, 'utf8');
    return text
      .split('\n')
      .slice(-lines - 1)
      .join('\n')
      .trim();
  } catch {
    return '';
  }
}

// ─── Copies of the database files, for an update's rollback ──────────────────
// Taken while the app is stopped, so a plain file copy is consistent.
function snapshotDb(dir = P.preUpdate) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const s of ['', '-wal', '-shm']) {
    if (existsSync(P.db + s)) copyFileSync(P.db + s, join(dir, basename(P.db) + s));
  }
}
function restoreDbSnapshot() {
  if (!existsSync(join(P.preUpdate, basename(P.db)))) return false;
  for (const s of ['', '-wal', '-shm']) {
    rmSync(P.db + s, { force: true });
    const from = join(P.preUpdate, basename(P.db) + s);
    if (existsSync(from)) copyFileSync(from, P.db + s);
  }
  return true;
}

// ─── Going back a version with the data ──────────────────────────────────────
/**
 * Can the release in `dir` take over the database as it is now? Asks the
 * running release, which knows how to undo its own changes.
 * → { needed, possible, reason, loses }
 */
function canGoBackTo(dir) {
  const script = join(currentDir() ?? '', 'packages', 'db', 'dist', 'can-go-back.js');
  const migrations = join(dir, 'packages', 'db', 'migrations');
  if (!existsSync(script)) return { needed: false, possible: true, reason: null, loses: [] };
  const res = capture(process.execPath, [script, migrations], {
    env: { ...process.env, CRM_DATA_DIR: DATA },
  });
  if (res.code !== 0) throw new Error(`Couldn’t check the database: ${res.err || res.out}`);
  return JSON.parse(res.out);
}
const allowDowngradeTo = (version) =>
  writeJson(P.allowDowngrade, { to: version, at: new Date().toISOString() });

// ─── crmctl update ────────────────────────────────────────────────────────────
async function update(opts) {
  mkdirSync(P.update, { recursive: true });
  const lock = readJson(P.updateLock);
  if (lock && alive(lock.pid)) fail('An update is already running.');
  writeJson(P.updateLock, { pid: process.pid, at: new Date().toISOString() });

  const from = releaseInfo(currentDir());
  const status = {
    state: 'running',
    step: 'Checking for updates',
    from,
    startedAt: new Date().toISOString(),
  };
  const set = (patch) => {
    Object.assign(status, patch);
    writeJson(P.updateStatus, status);
    if (patch.step) appendFileSync(P.updateLog, `[${new Date().toISOString()}] ${patch.step}\n`);
    if (!opts.quiet && patch.step) say(patch.step);
  };
  writeFileSync(P.updateLog, '');
  set({ step: 'Checking for updates' });

  try {
    if (!supervisorRunning())
      throw new Error(
        'The CRM service isn’t running, so it can’t be updated in place. Run `crmctl start` first.',
      );
    const cfg = config();
    const target = opts.fromDir
      ? { ref: 'local', sha: randomBytes(20).toString('hex') }
      : await resolveTarget(opts.ref, cfg.channel);
    set({ to: target });
    if (!opts.force && from?.sha === target.sha) {
      set({ state: 'done', step: 'Already up to date', finishedAt: new Date().toISOString() });
      return;
    }

    set({ step: `Downloading and building ${target.ref} (${target.sha.slice(0, 7)})` });
    const dir = await stage(target, { fromDir: opts.fromDir, log: P.updateLog });
    const info = releaseInfo(dir);
    set({ to: { ...target, version: info.version } });

    // An older release: check the data can follow before stopping anything.
    // Naming the release is the permission; without --ref it's never older.
    const back = canGoBackTo(dir);
    if (back.needed) {
      if (!back.possible) {
        throw new Error(`Your data can’t go back to ${info.version}. ${back.reason}`);
      }
      if (!opts.ref) throw new Error(`${info.version} is older than your data.`);
      allowDowngradeTo(info.version);
    }

    set({ step: 'Stopping the app' });
    await enterMaintenance('update');
    snapshotDb();
    const old = currentDir();
    const oldPrevious = previousDir();
    if (old) pointLink(P.previous, old);
    pointLink(P.current, dir);
    set({ step: `Starting ${info.version}` });
    leaveMaintenance();

    const check = await waitHealthy({ sha: target.sha }, (opts.timeout ?? 240) * 1000);
    if (check.ok) {
      pruneReleases();
      set({
        state: 'done',
        step: back.needed ? `Went back to ${info.version}` : `Updated to ${info.version}`,
        finishedAt: new Date().toISOString(),
      });
      return;
    }

    // Roll back: the old code and the database exactly as it was.
    const reason =
      check.reason ??
      (check.health
        ? `it started but reported ${check.health.database?.state ?? check.health.status}`
        : 'it didn’t answer its health check');
    set({ step: `${info.version} failed (${reason}). Putting the old version back` });
    rmSync(P.allowDowngrade, { force: true });
    await enterMaintenance('rollback');
    restoreDbSnapshot();
    if (old) pointLink(P.current, old);
    if (oldPrevious) pointLink(P.previous, oldPrevious);
    else rmSync(P.previous, { force: true });
    rmSync(dir, { recursive: true, force: true });
    leaveMaintenance();
    const again = await waitHealthy({ sha: from?.sha }, 180_000);
    set({
      state: again.ok ? 'rolled-back' : 'failed',
      step: again.ok
        ? `Rolled back to ${from?.version ?? 'the previous version'}`
        : 'Rolled back, but the previous version isn’t answering either',
      error: `${info.version} failed: ${reason}.`,
      logTail: tail(P.appLog, 30),
      finishedAt: new Date().toISOString(),
    });
    process.exitCode = 1;
  } catch (err) {
    leaveMaintenance();
    set({
      state: 'failed',
      step: 'Update failed; nothing was changed',
      error: err?.message ?? String(err),
      logTail: tail(P.updateLog, 30),
      finishedAt: new Date().toISOString(),
    });
    process.exitCode = 1;
  } finally {
    rmSync(P.updateLock, { force: true });
  }
}

async function versions() {
  const releases = ((await gh('releases?per_page=50')) ?? []).filter((r) => !r.draft);
  const cur = releaseInfo(currentDir());
  if (!releases.length) say('No releases yet.');
  for (const r of releases) {
    const v = r.tag_name.replace(/^v/, '');
    const marks = [v === cur?.version && 'you’re on this', r.prerelease && 'test version'];
    say(
      `${v.padEnd(14)}${(r.published_at ?? '').slice(0, 10)}  ${marks.filter(Boolean).join(', ')}`,
    );
  }
  say('\nMove to one with: crmctl use <version>');
}

/** What going back removes, and a yes. */
function confirmGoingBack(version, back, opts) {
  if (!back.needed) return true;
  say(`Your people, notes and history stay. Going back to ${version} removes:`);
  for (const l of back.loses.length ? back.loses : ['nothing']) say(`  - ${l}`);
  say('A backup is taken first.');
  return ask('Go back?', true, opts);
}

async function use(version, opts) {
  if (!version) fail('Which version? See `crmctl versions`.');
  const ref = semver(version) ? `v${version.replace(/^v/, '')}` : version;
  const target = await resolveTarget(ref).catch((err) =>
    fail(`${err.message} See \`crmctl versions\`.`),
  );
  say(`Getting ${ref} ready…`);
  const dir = await stage(target);
  const back = canGoBackTo(dir);
  if (!back.possible) fail(`Your data can’t go back to ${version}. ${back.reason}`);
  if (!confirmGoingBack(releaseInfo(dir)?.version ?? version, back, opts)) return;
  await update({ ...opts, ref });
}

async function rollback(opts) {
  const prev = previousDir();
  const cur = currentDir();
  if (!prev) fail('There is no previous release to go back to.');
  const info = releaseInfo(prev);
  const version = info?.version ?? basename(prev);
  const back = canGoBackTo(prev);
  const hasCopy = existsSync(join(P.preUpdate, basename(P.db)));
  // Data the newer release changed for good can't run on older code. The copy
  // from before the update can, but it's missing everything added since.
  const useCopy = back.needed && !back.possible;
  if (useCopy) {
    if (!hasCopy) fail(`Your data can’t go back to ${version}. ${back.reason}`);
    say(`Your data can’t go back to ${version} as it is: ${back.reason}`);
    say('The copy from just before the last update can, without anything added since.');
    if (!ask('Use that copy? What you have now is kept too.', false, opts)) return;
  } else if (!confirmGoingBack(version, back, opts)) return;

  say(`Going back to ${version}…`);
  await enterMaintenance('rollback');
  if (useCopy) {
    snapshotDb(P.beforeRollback);
    restoreDbSnapshot();
    say(`What you had is in ${P.beforeRollback}.`);
  } else if (back.needed) allowDowngradeTo(version);
  pointLink(P.current, prev);
  if (cur) pointLink(P.previous, cur);
  leaveMaintenance();
  const check = await waitHealthy({ sha: info?.sha }, 180_000);
  if (!check.ok) fail('It didn’t come back. See `crmctl logs`.');
  say('✓ Done.');
}

// ─── crmctl run: the supervisor ───────────────────────────────────────────────
async function supervise() {
  const cfg = config();
  mkdirSync(P.run, { recursive: true });
  mkdirSync(P.logs, { recursive: true });
  const prior = readJson(P.state);
  if (prior && prior.pid !== process.pid && alive(prior.pid) && prior.state !== 'stopped') {
    fail(`Another supervisor is already running (pid ${prior.pid}).`);
  }

  // Log file with rotation (10 MB × 3).
  let out = createWriteStream(P.appLog, { flags: 'a' });
  const rotateIfBig = () => {
    try {
      if (statSync(P.appLog).size < 10 * 1024 * 1024) return;
    } catch {
      return;
    }
    out.end();
    for (let i = 2; i >= 1; i--) {
      if (existsSync(`${P.appLog}.${i}`)) renameSync(`${P.appLog}.${i}`, `${P.appLog}.${i + 1}`);
    }
    renameSync(P.appLog, `${P.appLog}.1`);
    out = createWriteStream(P.appLog, { flags: 'a' });
  };
  const log = (stream, line) => {
    if (line) out.write(`${new Date().toISOString()} ${stream} ${line}\n`);
  };
  const note = (line) => log('[supervisor]', line);

  const state = {
    pid: process.pid,
    state: 'starting',
    port: cfg.port,
    since: new Date().toISOString(),
    restarts: 0,
    childPid: null,
    release: null,
    lastExit: null,
    message: null,
  };
  const save = (patch = {}) => {
    Object.assign(state, patch, { updatedAt: new Date().toISOString() });
    writeJson(P.state, state);
  };

  let child = null;
  let stopping = false;
  let nextStartAt = 0;
  let backoff = 1000;
  let healthyFails = 0;
  let startedAt = 0;

  const pipe = (proc, tag) => {
    createInterface({ input: proc.stdout }).on('line', (l) => log(tag, l));
    createInterface({ input: proc.stderr }).on('line', (l) => log(`${tag}!`, l));
  };

  const stopChild = () =>
    new Promise((done) => {
      if (!child) return done();
      const c = child;
      const timer = setTimeout(() => c.kill('SIGKILL'), 15000);
      c.once('exit', () => {
        clearTimeout(timer);
        done();
      });
      c.kill('SIGTERM');
    });

  const startChild = () => {
    const appDir = currentDir();
    if (!appDir) {
      save({ state: 'blocked', message: 'No release is installed. Run crmctl install.' });
      nextStartAt = Date.now() + 30000;
      return;
    }
    const info = releaseInfo(appDir) ?? {};
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(cfg.port),
      CRM_DATA_DIR: DATA,
      CRM_INSTALL_DIR: INSTALL,
      CRM_SUPERVISED: '1',
      CRM_COMMIT: info.sha ?? '',
      CRM_MDNS_NAME: cfg.mdnsName ?? '',
      PATH: `${dirname(process.execPath)}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    };
    rotateIfBig();
    note(`starting ${info.version ?? '?'} (${(info.sha ?? '').slice(0, 7)}) from ${appDir}`);
    save({ state: 'starting', release: info, message: null });

    // Migrate first (it backs up and rolls back on its own), then serve.
    const migrate = spawn(process.execPath, ['packages/db/dist/migrate.js'], { cwd: appDir, env });
    pipe(migrate, '[migrate]');
    child = migrate;
    migrate.once('exit', (code) => {
      child = null;
      if (stopping || existsSync(P.maintenance)) return;
      if (code !== 0) {
        const blocked = code === 3 || code === 4;
        note(`migrate exited with ${code}`);
        save({
          state: blocked ? 'blocked' : 'crashed',
          lastExit: { code, at: new Date().toISOString(), during: 'migrate' },
          message:
            code === 4
              ? 'The data is encrypted and its key isn’t on this Mac. Open the CRM and enter your recovery key.'
              : blocked
                ? 'The database belongs to a newer version. Update, or roll back the database.'
                : 'The database upgrade failed (it was rolled back). See the log.',
        });
        nextStartAt = Date.now() + (blocked ? 60000 : backoff);
        backoff = Math.min(backoff * 2, 60000);
        return;
      }
      const next = join(appDir, 'apps', 'web', 'node_modules', 'next', 'dist', 'bin', 'next');
      const web = spawn(
        process.execPath,
        [next, 'start', 'apps/web', '-p', String(cfg.port), '-H', cfg.host ?? '0.0.0.0'],
        { cwd: appDir, env },
      );
      pipe(web, '[app]');
      child = web;
      startedAt = Date.now();
      healthyFails = 0;
      save({ state: 'running', childPid: web.pid });
      web.once('exit', (code, signal) => {
        child = null;
        if (stopping || existsSync(P.maintenance) || existsSync(P.restart)) return;
        note(`app exited (${signal ?? code}); restarting in ${backoff / 1000}s`);
        state.restarts++;
        save({
          state: 'crashed',
          childPid: null,
          lastExit: { code, signal, at: new Date().toISOString(), during: 'app' },
        });
        nextStartAt = Date.now() + backoff;
        backoff = Math.min(backoff * 2, 60000);
      });
    });
  };

  // mDNS: answer for crm.local on the LAN, following the Mac's address.
  let mdns = null;
  let mdnsIp = null;
  const tickMdns = () => {
    if (!isMac || !cfg.mdnsName) return;
    const ip = lanAddress();
    if (ip === mdnsIp && mdns) return;
    mdns?.kill();
    mdns = null;
    mdnsIp = ip;
    if (!ip) return;
    mdns = spawn(
      '/usr/bin/dns-sd',
      [
        '-P',
        brandName(currentDir()),
        '_http._tcp',
        'local',
        String(cfg.port),
        `${cfg.mdnsName}.local`,
        ip,
      ],
      { stdio: 'ignore' },
    );
    mdns.once('exit', () => {
      mdns = null;
    });
  };

  const shutdown = async (sig) => {
    stopping = true;
    note(`supervisor stopping (${sig})`);
    mdns?.kill();
    await stopChild();
    save({ state: 'stopped', childPid: null });
    out.end(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  note(`supervisor started (pid ${process.pid}, port ${cfg.port})`);
  save();

  let busy = false;
  const tick = async () => {
    if (busy || stopping) return;
    busy = true;
    try {
      tickMdns();
      if (existsSync(P.maintenance)) {
        if (child) {
          note('stopping for maintenance');
          await stopChild();
        }
        if (state.state !== 'maintenance') save({ state: 'maintenance', childPid: null });
        nextStartAt = 0;
        backoff = 1000;
        return;
      }
      if (existsSync(P.restart)) {
        note('restart requested');
        await stopChild();
        rmSync(P.restart, { force: true });
        nextStartAt = 0;
      }
      if (!child && Date.now() >= nextStartAt) startChild();
      // A server that is up but stopped answering gets restarted too.
      if (child && state.state === 'running' && Date.now() - startedAt > 60000) {
        if (Date.now() - startedAt > 120000) backoff = 1000;
        const h = await health(cfg.port);
        healthyFails = h ? 0 : healthyFails + 1;
        if (healthyFails >= 4) {
          note('app stopped answering; restarting it');
          healthyFails = 0;
          state.restarts++;
          await stopChild();
          nextStartAt = 0;
        }
      }
    } catch (err) {
      note(`supervisor error: ${err?.stack ?? err}`);
    } finally {
      busy = false;
    }
  };
  setInterval(tick, 1000);
  await tick();
}

function lanAddress() {
  const ifaces = networkInterfaces();
  const order = Object.keys(ifaces).sort((a, b) => {
    const rank = (n) => (/^en\d/.test(n) ? Number(n.slice(2)) : /^eth/.test(n) ? 10 : 50);
    return rank(a) - rank(b);
  });
  for (const name of order) {
    if (/^(utun|bridge|awdl|llw|lo|docker|veth|tailscale)/.test(name)) continue;
    const v4 = ifaces[name]?.find((i) => i.family === 'IPv4' && !i.internal);
    if (v4) return v4.address;
  }
  return null;
}

// ─── launchd ──────────────────────────────────────────────────────────────────
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function plist(kind) {
  const user = userInfo().username;
  const nodeBin = dirname(process.execPath);
  const env = {
    HOME,
    CRM_INSTALL_DIR: INSTALL,
    CRM_DATA_DIR: DATA,
    PATH: `${nodeBin}:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin`,
    NODE_ENV: 'production',
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(join(INSTALL, 'node', 'bin', 'node'))}</string>
    <string>${xml(join(P.current, 'scripts', 'mac', 'crmctl.mjs'))}</string>
    <string>run</string>
  </array>
${kind === 'daemon' ? `  <key>UserName</key><string>${xml(user)}</string>\n  <key>GroupName</key><string>staff</string>\n` : ''}  <key>WorkingDirectory</key><string>${xml(INSTALL)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env)
  .map(([k, v]) => `    <key>${k}</key><string>${xml(v)}</string>`)
  .join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>AbandonProcessGroup</key><true/>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>${xml(P.supervisorLog)}</string>
  <key>StandardErrorPath</key><string>${xml(P.supervisorLog)}</string>
</dict>
</plist>
`;
}

function installService(kind) {
  mkdirSync(P.logs, { recursive: true });
  const body = plist(kind);
  if (kind === 'daemon') {
    const tmp = join(tmpdir(), `${LABEL}.plist`);
    writeFileSync(tmp, body);
    say(
      'Your password is needed once, to start the CRM when the Mac boots (before anyone logs in).',
    );
    if (
      run('sudo', ['install', '-m', '644', '-o', 'root', '-g', 'wheel', tmp, daemonPlist]) !== 0
    ) {
      fail(
        'Couldn’t install the startup item. Run again, or use --agent to start at login instead.',
      );
    }
    run('sudo', ['launchctl', 'bootout', `system/${LABEL}`], { stdio: 'ignore' });
    if (run('sudo', ['launchctl', 'bootstrap', 'system', daemonPlist]) !== 0) {
      fail('launchd refused the startup item.');
    }
    rmSync(agentPlist, { force: true });
  } else {
    mkdirSync(dirname(agentPlist), { recursive: true });
    writeFileSync(agentPlist, body);
    const domain = `gui/${process.getuid()}`;
    run('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' });
    if (run('launchctl', ['bootstrap', domain, agentPlist]) !== 0)
      fail('launchd refused the login item.');
  }
}

function serviceTarget() {
  if (existsSync(daemonPlist)) return { domain: 'system', plist: daemonPlist, sudo: true };
  if (existsSync(agentPlist))
    return { domain: `gui/${process.getuid()}`, plist: agentPlist, sudo: false };
  return null;
}

function launchctl(argv, sudo) {
  return sudo ? run('sudo', ['launchctl', ...argv]) : run('launchctl', argv);
}

// ─── Tailscale and power ──────────────────────────────────────────────────────
function tailscaleBin() {
  for (const c of [
    process.env.CRM_TAILSCALE_BIN,
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    '/opt/homebrew/bin/tailscale',
    '/usr/local/bin/tailscale',
    '/usr/bin/tailscale',
  ]) {
    if (c && existsSync(c)) return c;
  }
  return capture('sh', ['-c', 'command -v tailscale']).out || null;
}

function offerTailscale(cfg, opts) {
  const bin = tailscaleBin();
  if (!bin) {
    say(
      '• Tailscale isn’t installed. Install it (tailscale.com/download) to reach the CRM over https from anywhere; Settings → Access turns it on.',
    );
    return;
  }
  const st = capture(bin, ['status', '--json']);
  let status;
  try {
    status = JSON.parse(st.out);
  } catch {
    status = null;
  }
  if (status?.BackendState !== 'Running') {
    say(
      '• Tailscale is installed but not connected. Sign in to it, then turn on https in Settings → Access.',
    );
    return;
  }
  const host = String(status.Self?.DNSName ?? '').replace(/\.$/, '');
  if (!ask(`Serve the CRM over https on your tailnet (https://${host})?`, true, opts)) return;
  const res = capture(bin, ['serve', '--bg', String(cfg.port)], { timeout: 30000 });
  if (res.code === 0) say(`✓ https://${host} works on every device in your tailnet.`);
  else
    say(
      `• Tailscale said: ${res.err || res.out}\n  Turn on HTTPS certificates at https://login.tailscale.com/admin/dns, then use Settings → Access.`,
    );
}

function offerPower(opts) {
  if (!isMac) return;
  if (
    !ask(
      'Keep this Mac awake and have it start again after a power cut? (recommended for a Mac mini server)',
      true,
      opts,
    )
  )
    return;
  if (run('sudo', ['pmset', '-a', 'sleep', '0', 'autorestart', '1']) === 0) {
    say('✓ Sleep is off and the Mac restarts after a power failure.');
  }
}

function openBrowser(url) {
  if (isMac) spawnSync('open', [url]);
  else say(`Open ${url}`);
}

// ─── crmctl install ───────────────────────────────────────────────────────────
async function install(opts) {
  const cfg = config();
  if (opts.port) cfg.port = Number(opts.port);
  if (opts.ref) cfg.channel = opts.ref.match(/^v?\d+\.\d+\.\d+$/) ? 'release' : opts.ref;
  if (opts.channel) cfg.channel = opts.channel;
  cfg.service = opts.agent ? 'agent' : opts['no-service'] || !isMac ? 'none' : 'daemon';
  if (opts['no-mdns']) cfg.mdnsName = '';
  mkdirSync(INSTALL, { recursive: true });
  mkdirSync(DATA, { recursive: true });
  writeJson(P.config, cfg);

  say(`Installing into ${INSTALL}`);
  say(`Your data lives in ${DATA}\n`);
  const target = opts.fromDir
    ? { ref: 'local', sha: randomBytes(20).toString('hex') }
    : await resolveTarget(opts.ref, cfg.channel);
  say(`Release: ${target.ref} (${target.sha.slice(0, 7)})`);
  const dir = await stage(target, { fromDir: opts.fromDir });
  const old = currentDir();
  if (old && old !== dir) pointLink(P.previous, old);
  pointLink(P.current, dir);
  pruneReleases();

  // The crmctl command, for later.
  const binDir = join(INSTALL, 'bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(
    join(binDir, 'crmctl'),
    `#!/bin/sh\nexport CRM_INSTALL_DIR="${INSTALL}" CRM_DATA_DIR="${DATA}"\nexec "${join(INSTALL, 'node', 'bin', 'node')}" "${join(P.current, 'scripts', 'mac', 'crmctl.mjs')}" "$@"\n`,
    { mode: 0o755 },
  );

  if (cfg.service === 'none') {
    say(`\n✓ Built. Start it with: ${join(binDir, 'crmctl')} run`);
    return;
  }
  installService(cfg.service);
  say('\nStarting…');
  const check = await waitHealthy({ sha: target.sha }, 240_000);
  if (!check.ok) fail(`It didn’t start. The log is at ${P.appLog}:\n\n${tail(P.appLog, 30)}`);
  say(
    `✓ Running on port ${cfg.port}. It starts at ${cfg.service === 'daemon' ? 'boot' : 'login'} and restarts itself if it stops.\n`,
  );

  offerTailscale(cfg, opts);
  offerPower(opts);

  const ip = lanAddress();
  say(`\nOpen it at:`);
  say(`  this Mac       http://localhost:${cfg.port}`);
  if (cfg.mdnsName) say(`  your network   http://${cfg.mdnsName}.local:${cfg.port}`);
  if (ip) say(`                 http://${ip}:${cfg.port}`);
  say(
    `\nSettings → Access has QR codes for your phone. Manage it with:\n  "${join(binDir, 'crmctl')}" status | update | rollback | logs`,
  );
  if (!opts['no-open']) openBrowser(`http://localhost:${cfg.port}`);
}

async function uninstall(opts) {
  if (
    !ask(
      `Remove the CRM service and app files in ${INSTALL}? Your data in ${DATA} stays.`,
      false,
      opts,
    )
  )
    return;
  const svc = serviceTarget();
  if (svc) {
    launchctl(['bootout', `${svc.domain}/${LABEL}`], svc.sudo);
    if (svc.sudo) run('sudo', ['rm', '-f', svc.plist]);
    else rmSync(svc.plist, { force: true });
  }
  rmSync(INSTALL, { recursive: true, force: true });
  say(`✓ Removed. Your data is still in ${DATA}.`);
}

async function status() {
  const st = readJson(P.state);
  const h = await health();
  const cur = releaseInfo(currentDir());
  const prev = releaseInfo(previousDir());
  const up = readJson(P.updateStatus);
  say(`Release   ${cur ? `${cur.version} (${cur.sha.slice(0, 7)}, ${cur.ref})` : 'none'}`);
  if (prev) say(`Previous  ${prev.version} (${prev.sha.slice(0, 7)})`);
  say(`Service   ${serviceTarget()?.domain ?? 'not installed'}`);
  say(
    `State     ${st && alive(st.pid) ? st.state : 'not running'}${st?.message ? ` – ${st.message}` : ''}`,
  );
  say(`Health    ${h ? `${h.status}, database ${h.database?.state}` : 'not answering'}`);
  say(`Data      ${DATA}`);
  if (up) say(`Update    ${up.state}: ${up.step}${up.error ? ` (${up.error})` : ''}`);
}

// ─── main ────────────────────────────────────────────────────────────────────
const [cmd = 'help', ...rest] = process.argv.slice(2);
const opts = args(rest);
opts.fromDir = opts['from-dir'];

switch (cmd) {
  case 'install':
    await install(opts);
    break;
  case 'run':
    await supervise();
    break;
  case 'update':
    await update({ ...opts, timeout: opts.timeout ? Number(opts.timeout) : undefined });
    break;
  case 'versions':
    await versions();
    break;
  case 'use':
    await use(opts._[0], opts);
    break;
  case 'rollback':
    await rollback(opts);
    break;
  case 'status':
    await status();
    break;
  case 'restart':
    mkdirSync(P.run, { recursive: true });
    writeFileSync(P.restart, new Date().toISOString());
    say('Restarting…');
    say(
      (await waitHealthy(null, 120_000)).ok ? '✓ Back up.' : 'Not answering yet; see crmctl logs.',
    );
    break;
  case 'start':
  case 'stop': {
    const svc = serviceTarget();
    if (!svc) fail('The service isn’t installed.');
    launchctl(
      cmd === 'start'
        ? ['bootstrap', svc.domain, svc.plist]
        : ['bootout', `${svc.domain}/${LABEL}`],
      svc.sudo,
    );
    break;
  }
  case 'open':
    openBrowser(`http://localhost:${config().port}`);
    break;
  case 'logs':
    say(tail(P.appLog, Number(opts.lines ?? 100)));
    break;
  case 'resolve':
    say(JSON.stringify(await resolveTarget(opts.ref, opts.channel ?? config().channel)));
    break;
  case 'uninstall':
    await uninstall(opts);
    break;
  default:
    say(
      'crmctl install | run | update | versions | use <version> | rollback | status | restart | start | stop | open | logs | uninstall',
    );
}
