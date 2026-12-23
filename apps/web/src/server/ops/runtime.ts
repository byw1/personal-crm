import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '@crm/db';

/**
 * How this copy of the app is being run, and where the Mac mini supervisor
 * (scripts/mac/crmctl.mjs) keeps its files. The layout here must match
 * crmctl's `P` table.
 */
/**
 * - `app`: inside the Mac app (apps/mac), which runs and updates the server.
 * - `mac`: the headless Mac install (scripts/mac/crmctl.mjs).
 */
export type RunMode = 'app' | 'mac' | 'docker' | 'source';

export interface ReleaseInfo {
  version: string;
  ref: string;
  sha: string;
  builtAt?: string;
}

export interface SupervisorState {
  pid: number;
  state: 'starting' | 'running' | 'crashed' | 'blocked' | 'maintenance' | 'stopped';
  since: string;
  restarts: number;
  message: string | null;
  lastExit: { code: number | null; signal?: string | null; at: string; during: string } | null;
  updatedAt?: string;
}

export interface UpdateStatus {
  state: 'running' | 'done' | 'rolled-back' | 'failed';
  step: string;
  from?: ReleaseInfo | null;
  to?: { ref: string; sha: string; version?: string };
  error?: string;
  logTail?: string;
  startedAt: string;
  finishedAt?: string;
}

const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
};

export function runPaths() {
  const data = dataDir();
  const install = process.env.CRM_INSTALL_DIR?.trim() || null;
  return {
    data,
    install,
    current: install ? join(install, 'current') : null,
    previous: install ? join(install, 'previous') : null,
    config: install ? join(install, 'config.json') : null,
    crmctl: install ? join(install, 'current', 'scripts', 'mac', 'crmctl.mjs') : null,
    node: install ? join(install, 'node', 'bin', 'node') : process.execPath,
    state: join(data, 'run', 'state.json'),
    restart: join(data, 'run', 'restart'),
    /** The web Update button asks the Mac app to install an update by writing this. */
    updateRequest: join(data, 'run', 'update-request'),
    logs: join(data, 'logs'),
    appLog: join(data, 'logs', 'crm.log'),
    supervisorLog: join(data, 'logs', 'supervisor.log'),
    updateStatus: join(data, 'update', 'status.json'),
    updateLog: join(data, 'update', 'update.log'),
  };
}

export function runMode(): RunMode {
  if (process.env.CRM_RUNTIME === 'mac-app') return 'app';
  if (process.env.CRM_SUPERVISED === '1' && process.env.CRM_INSTALL_DIR) return 'mac';
  if (existsSync('/.dockerenv') || process.env.CRM_DATA_DIR === '/data') return 'docker';
  return 'source';
}

export function installConfig(): { port: number; mdnsName: string; channel: string } {
  const p = runPaths();
  const cfg = (p.config && readJson<Record<string, unknown>>(p.config)) || {};
  return {
    port: Number(cfg.port ?? process.env.PORT ?? 3100),
    mdnsName: String(cfg.mdnsName ?? process.env.CRM_MDNS_NAME ?? ''),
    channel: String(cfg.channel ?? 'release'),
  };
}

const releaseAt = (link: string | null): ReleaseInfo | null => {
  if (!link) return null;
  try {
    return readJson<ReleaseInfo>(join(realpathSync(link), '.crm-release.json'));
  } catch {
    return null;
  }
};

export const currentRelease = () => releaseAt(runPaths().current);
export const previousRelease = () => releaseAt(runPaths().previous);
export const supervisorState = () => readJson<SupervisorState>(runPaths().state);

const STUCK_MS = 60 * 60 * 1000;

/** The last update, or the one running. One that never finished doesn't block the next. */
export function updateStatus(): UpdateStatus | null {
  const s = readJson<UpdateStatus>(runPaths().updateStatus);
  if (s?.state === 'running' && Date.now() - new Date(s.startedAt).getTime() > STUCK_MS) {
    return { ...s, state: 'failed', error: `It stopped at “${s.step}” and never finished.` };
  }
  return s;
}
export const appCommit = () => process.env.CRM_COMMIT?.trim() || null;
