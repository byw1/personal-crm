import type { BackupCheck, BackupRun } from '@crm/db';

export type Health = 'good' | 'warn' | 'bad';

const DAY_MS = 24 * 3_600_000;

/**
 * How healthy are backups? Bad after two missed nights, when the last run
 * failed, or when a backup didn't pass its test restore.
 */
export function backupHealth(
  lastOk: BackupRun | null,
  last: BackupRun | null,
  enabled: boolean,
  extra: { check?: BackupCheck | null; secondDir?: string | null; secondOkAt?: string | null } = {},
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
  const failed = extra.check?.places.find((p) => !p.ok);
  if (failed) return { health: 'bad', text: `The test restore failed: ${failed.error}` };
  if (extra.secondDir && last?.second?.dir === extra.secondDir && !last.second.ok) {
    const days = extra.secondOkAt
      ? Math.floor((Date.now() - new Date(extra.secondOkAt).getTime()) / DAY_MS)
      : null;
    return {
      health: days !== null && days < 3 ? 'warn' : 'bad',
      text: `The second copy failed: ${last.second.error}`,
    };
  }
  return { health: 'good', text: 'Backups are current.' };
}
