import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { STABLE } from '@crm/brand';

/**
 * Where the CRM keeps its data. Everything lives in one folder: the database
 * file and, unless told otherwise, its backups. Copy the folder and you have
 * copied the CRM.
 *
 * - `CRM_DATA_DIR` wins (Docker sets it to `/data`).
 * - macOS: `~/Library/Application Support/personal-crm`
 * - elsewhere: `$XDG_DATA_HOME/personal-crm`, else `~/.local/share/personal-crm`
 *
 * The folder name comes from `STABLE`, not the brand, so a rename never
 * strands an existing install's data.
 */
export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.CRM_DATA_DIR?.trim();
  if (explicit) return absolute(explicit);
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', STABLE.dataDirName);
  }
  const xdg = env.XDG_DATA_HOME?.trim();
  return join(xdg ? absolute(xdg) : join(homedir(), '.local', 'share'), STABLE.dataDirName);
}

/** The SQLite file. `CRM_DATABASE_PATH` overrides it (tests, unusual setups). */
export function databasePath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.CRM_DATABASE_PATH?.trim();
  if (explicit) return explicit === ':memory:' ? explicit : absolute(explicit);
  return join(dataDir(env), STABLE.databaseFile);
}

/** Backups go here unless `CRM_BACKUP_DIR` says otherwise. */
export function backupDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.CRM_BACKUP_DIR?.trim();
  if (explicit) return absolute(explicit);
  return join(dataDir(env), 'backups');
}

function absolute(p: string): string {
  const expanded = p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;
  return isAbsolute(expanded) ? expanded : resolve(expanded);
}
