import { closeSync, openSync, readFileSync, readSync, statfsSync, statSync } from 'node:fs';
import { cpus, freemem, totalmem, uptime as osUptime } from 'node:os';
import {
  APP_VERSION,
  backupConfig,
  backupHistory,
  databasePath,
  getDb,
  upgradeStatus,
  type BackupRun,
} from '@crm/db';
import { jobsStatus } from '../jobs/host';
import { recentErrors, type LoggedError } from './errors';
import {
  appCommit,
  currentRelease,
  previousRelease,
  runMode,
  runPaths,
  supervisorState,
  updateStatus,
} from './runtime';

export type Health = 'good' | 'warn' | 'bad';

export interface DiskInfo {
  path: string;
  freeBytes: number;
  totalBytes: number;
}

export function disk(path: string): DiskInfo | null {
  try {
    const s = statfsSync(path);
    return { path, freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

const size = (f: string) => {
  try {
    return statSync(f).size;
  } catch {
    return 0;
  }
};

/** How healthy are backups? Bad after two missed nights or when the last run failed. */
export function backupHealth(
  lastOk: BackupRun | null,
  last: BackupRun | null,
  enabled: boolean,
): {
  health: Health;
  text: string;
} {
  if (!enabled) return { health: 'warn', text: 'Nightly backups are off.' };
  if (last && !last.ok) return { health: 'bad', text: `The last backup failed: ${last.error}` };
  if (!lastOk)
    return { health: 'warn', text: 'No backup yet. The first one runs within a few minutes.' };
  const hours = (Date.now() - new Date(lastOk.at).getTime()) / 3_600_000;
  if (hours > 50)
    return { health: 'bad', text: `The last good backup is ${Math.round(hours / 24)} days old.` };
  return { health: 'good', text: 'Backups are current.' };
}

/** Lines from the app log that look like errors, newest first. */
export function logErrors(limit = 20): LoggedError[] {
  let text = '';
  try {
    const file = runPaths().appLog;
    const s = statSync(file).size;
    const start = Math.max(0, s - 512 * 1024);
    const buf = Buffer.alloc(s - start);
    const fd = openSync(file, 'r');
    readSync(fd, buf, 0, buf.length, start);
    closeSync(fd);
    text = buf.toString('utf8');
  } catch {
    return [];
  }
  const out: LoggedError[] = [];
  for (const line of text.split('\n').reverse()) {
    // crmctl writes "<iso> [app]! line" for stderr.
    const m = /^(\S+) \[(app|migrate|supervisor)\](!?) (.*)$/.exec(line);
    if (!m) continue;
    if (m[3] !== '!' && !/\b(error|fatal|failed|crash)/i.test(m[4]!)) continue;
    if (/^\s*$/.test(m[4]!)) continue;
    out.push({ at: m[1]!, message: `[${m[2]}] ${m[4]}` });
    if (out.length >= limit) break;
  }
  return out;
}

export function systemStatus() {
  const db = getDb();
  const dbFile = databasePath();
  const cfg = backupConfig(db);
  const hist = backupHistory(db);
  const p = runPaths();
  return {
    version: APP_VERSION,
    commit: appCommit(),
    mode: runMode(),
    release: currentRelease(),
    previous: previousRelease(),
    supervisor: supervisorState(),
    update: updateStatus(),
    jobs: jobsStatus(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    processUptimeSec: Math.round(process.uptime()),
    machineUptimeSec: Math.round(osUptime()),
    memory: {
      rss: process.memoryUsage().rss,
      free: freemem(),
      total: totalmem(),
      cpus: cpus().length,
    },
    database: {
      path: dbFile,
      sizeBytes: size(dbFile),
      walBytes: size(`${dbFile}-wal`),
      schema: upgradeStatus(db),
    },
    disks: {
      data: disk(p.data),
      backups: disk(cfg.dir),
    },
    backups: { config: cfg, ...hist, ...backupHealth(hist.lastOk, hist.last, cfg.enabled) },
    errors: [...recentErrors(), ...logErrors()].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 25),
    logs: p.appLog,
  };
}

export function readTail(file: string, maxBytes: number): string {
  try {
    const text = readFileSync(file);
    return text.subarray(Math.max(0, text.length - maxBytes)).toString('utf8');
  } catch {
    return '';
  }
}
