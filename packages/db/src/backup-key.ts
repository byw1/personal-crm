import type Sqlite from 'better-sqlite3';
import { deriveBackupKey, type BackupKey } from './backup-crypto.js';
import { keyFor } from './driver.js';

/** What new backups are locked with, as kept in `app_settings`. */
export interface EncryptionSetting {
  current: BackupKey | null;
  /** Earlier passphrases' keys, so their backups still restore here. */
  previous: BackupKey[];
  /** `current` comes from the recovery key: the database is encrypted and no passphrase was picked. */
  usesRecoveryKey?: boolean;
}

export const ENCRYPTION_SETTING = 'backup.encryption';

export function readEncryptionSetting(sqlite: Sqlite.Database): EncryptionSetting {
  let v: Partial<EncryptionSetting> | undefined;
  try {
    const row = sqlite
      .prepare('select value from app_settings where key = ?')
      .get(ENCRYPTION_SETTING) as { value: string | null } | undefined;
    v = row?.value ? (JSON.parse(row.value) as Partial<EncryptionSetting>) : undefined;
  } catch {
    /* a database from before this setting */
  }
  return {
    current: v?.current ?? null,
    previous: v?.previous ?? [],
    usesRecoveryKey: !!v?.current && !!v.usesRecoveryKey,
  };
}

/** The recovery key of an open database, or null when it isn't encrypted. */
export const recoveryKeyOf = (sqlite: Sqlite.Database): string | null =>
  sqlite.memory ? null : (keyFor(sqlite.name)?.recoveryKey ?? null);

/**
 * The key to lock a backup with, or null for a plain one. An encrypted
 * database never gets a plain backup, whatever the settings say.
 */
export function backupKeyFor(sqlite: Sqlite.Database): BackupKey | null {
  const { current } = readEncryptionSetting(sqlite);
  if (current) return current;
  const recovery = recoveryKeyOf(sqlite);
  return recovery ? deriveBackupKey(recovery) : null;
}
