import { statSync } from 'node:fs';
import { backupDir, dataDir, listBackups, type BackupConfig, type BackupFile } from '@crm/db';

export interface ListedBackup extends BackupFile {
  /** There's another copy of it in the second folder. */
  alsoSecond: boolean;
  /** The second folder's copy is the only one. */
  onlySecond: boolean;
}

/** Every backup this copy can restore, newest first, each one listed once. */
export function allBackups(config: BackupConfig): ListedBackup[] {
  const second = config.secondDir ? listBackups(config.secondDir) : [];
  const inSecond = new Set(second.map((b) => b.name));
  const out = new Map<string, ListedBackup>();
  for (const dir of new Set([config.dir, backupDir()])) {
    for (const b of listBackups(dir)) {
      if (!out.has(b.name)) {
        out.set(b.name, { ...b, alsoSecond: inSecond.has(b.name), onlySecond: false });
      }
    }
  }
  for (const b of second) {
    if (!out.has(b.name)) out.set(b.name, { ...b, alsoSecond: false, onlySecond: true });
  }
  return [...out.values()].sort((a, b) => (a.at < b.at ? 1 : -1));
}

/**
 * Would this folder go down with the disk the data is on? Folders that sync to
 * a cloud drive don't count: their copy is elsewhere too.
 */
export function onDataDisk(dir: string): boolean {
  if (/\/(Mobile Documents|CloudStorage|Dropbox|OneDrive|Google Drive)(\/|$)/.test(dir))
    return false;
  try {
    return statSync(dir).dev === statSync(dataDir()).dev;
  } catch {
    return false;
  }
}
