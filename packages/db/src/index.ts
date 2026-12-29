export {
  getDb,
  closeDb,
  openSqlite,
  createDb,
  nativeBinding,
  openSqliteReadonly,
  onCloseDb,
  schema,
  type Database,
} from './client.js';
export { dataDir, databasePath, backupDir } from './paths.js';
export { backupTo, backupFileName, pruneBackups } from './backup.js';
export { ensureAppSecret } from './secret.js';
export {
  createSavedCodes,
  createShortCode,
  redeemRecoveryCode,
  pruneRecoveryCodes,
  savedCodesStatus,
  ownerAccount,
  SAVED_CODES,
  type RecoveryKind,
} from './recovery.js';
export { upgradeDatabase, upgradeOpen, UpgradeError, type UpgradeResult } from './upgrade.js';
export { planDowngrade, allowDowngradeTo, type DowngradePlan } from './downgrade.js';
export { APP_VERSION, PACKAGE_VERSION, compareVersions } from './version.js';
export { upgradeStatus, type UpgradeStatus } from './status.js';
export { EXPECTED_MIGRATION_COUNT } from './migrations-meta.js';
export { enqueueJob, claimJob, completeJob, failJob, type ClaimedJob } from './jobs.js';
export {
  searchIndex,
  SEARCH_KINDS,
  type SearchHit,
  type SearchKind,
  type SearchOptions,
} from './search.js';
export { nameVariants, type NameMatch } from './names.js';
export * as tables from './schema/index.js';
export * from './schema/index.js';

// Re-export drizzle-orm query helpers so consumers don't need a direct dep.
export {
  eq,
  ne,
  and,
  or,
  not,
  inArray,
  notInArray,
  isNull,
  isNotNull,
  gt,
  gte,
  lt,
  lte,
  like,
  desc,
  asc,
  sql,
  count,
  exists,
} from 'drizzle-orm';
export { getSetting, setSetting } from './settings.js';
export {
  BACKUP_DEFAULTS,
  backupConfig,
  saveBackupConfig,
  backupHistory,
  checkBackupDir,
  describeFsError,
  runBackup,
  isBackupDue,
  listBackups,
  inspectBackup,
  restoreFromBackup,
  migrationsFolder,
  RestoreError,
  backupsEncrypted,
  setBackupPassphrase,
  backupsUseRecoveryKey,
  type BackupConfig,
  type BackupRun,
  type BackupFile,
  type BackupKind,
  type BackupInspection,
} from './backups.js';
export {
  BackupPassphraseError,
  MIN_PASSPHRASE_LENGTH,
  isEncryptedBackup,
} from './backup-crypto.js';
export {
  checkBackups,
  isBackupCheckDue,
  testRestore,
  type BackupCheck,
  type BackupCheckPlace,
} from './backup-check.js';
export {
  ENCRYPTION_SINCE,
  TOO_OLD,
  countUnlockedBackups,
  currentRecoveryKey,
  decryptDatabase,
  encryptDatabase,
  encryptionStatus,
  lockOlderBackups,
  type EncryptionStatus,
} from './encryption.js';
export {
  isEncryptedDatabase,
  keyFromEnvironment,
  newRecoveryKey,
  parseRecoveryKey,
  type KeyPlace,
} from './database-key.js';
export { DatabaseLockedError } from './driver.js';
