import { existsSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { testRestore } from './backup-check.js';
import { encryptBackupFile, ENCRYPTED_SUFFIX } from './backup-crypto.js';
import { readEncryptionSetting, recoveryKeyOf } from './backup-key.js';
import { backupConfig, backupSecrets, listBackups, runBackup, setBackupKey } from './backups.js';
import { backupFileName } from './backup.js';
import { closeDb, getDb } from './client.js';
import { convertDatabase } from './convert.js';
import {
  canStoreKey,
  forgetKey,
  isEncryptedDatabase,
  keyFromEnvironment,
  parseRecoveryKey,
  storeKey,
  type KeyPlace,
} from './database-key.js';
import { forgetKnownKey, keyFor, openFile } from './driver.js';
import { backupDir, databasePath } from './paths.js';

/**
 * Encrypting the live database, and undoing it.
 *
 * Everything stays readable through the change: the key is saved and read
 * back first, a locked backup is taken, the converted copy is checked, and
 * only then does it take the original's place (convert.ts). From then on
 * every backup is locked too, with the recovery key unless a passphrase was
 * picked.
 *
 * Callers must make sure no other process has the database open.
 */

/** The first release that can open an encrypted database. Older ones can't be gone back to. */
export const ENCRYPTION_SINCE = '0.2.0';

export const TOO_OLD =
  'It can’t open an encrypted database. Turn encryption off first, in Settings → Backups.';

export interface EncryptionStatus {
  on: boolean;
  /** Where the key is, when it's on. */
  place: KeyPlace | null;
  /** Can this copy keep a key itself, or was one given through the environment? */
  ready: boolean;
}

export function encryptionStatus(
  path = databasePath(),
  env: NodeJS.ProcessEnv = process.env,
): EncryptionStatus {
  const key = keyFor(path);
  return {
    on: !!key,
    place: key?.place ?? null,
    ready: canStoreKey(env) || !!keyFromEnvironment(env),
  };
}

/** The recovery key of the encrypted database, to show its owner again. */
export const currentRecoveryKey = (path = databasePath()) => keyFor(path)?.recoveryKey ?? null;

interface ConvertOptions {
  databasePath?: string;
  env?: NodeJS.ProcessEnv;
}

export async function encryptDatabase(
  recoveryKey: string,
  opts: ConvertOptions = {},
): Promise<{ place: KeyPlace }> {
  const path = opts.databasePath ?? databasePath(opts.env);
  const env = opts.env ?? process.env;
  const key = parseRecoveryKey(recoveryKey);
  if (!key) throw new Error('That isn’t a recovery key.');
  if (keyFor(path)) throw new Error('The database is already encrypted.');
  const fromEnv = keyFromEnvironment(env);
  if (fromEnv && fromEnv !== key) {
    throw new Error('CRM_DATABASE_KEY is set to a different key. Use that one, or remove it.');
  }
  const place = storeKey(path, key, env);

  const db = getDb(path);
  const hadPassphrase = !!readEncryptionSetting(db.$client).current;
  if (!hadPassphrase) setBackupKey(db, key, true);
  try {
    const safety = await runBackup(db, 'before-encryption', { env });
    if (!safety.ok) throw new Error(`Couldn’t back up first: ${safety.error}`);
    closeDb();
    convertDatabase(path, key);
  } catch (err) {
    closeDb();
    // Not encrypted after all: backups go back to how they were.
    if (!hadPassphrase && !keyFor(path)) setBackupKey(getDb(path), null, false);
    throw err;
  }
  getDb(path);
  return { place };
}

export async function decryptDatabase(opts: ConvertOptions = {}): Promise<void> {
  const path = opts.databasePath ?? databasePath(opts.env);
  const env = opts.env ?? process.env;
  if (!keyFor(path)) throw new Error('The database isn’t encrypted.');
  const db = getDb(path);
  // Backups locked with the recovery key still open here afterwards, because
  // its derived key stays in the settings.
  const setting = readEncryptionSetting(db.$client);
  if (!setting.current) setBackupKey(db, recoveryKeyOf(db.$client), true);
  const safety = await runBackup(db, 'before-encryption', { env });
  if (!safety.ok) throw new Error(`Couldn’t back up first: ${safety.error}`);
  closeDb();
  try {
    convertDatabase(path, null);
  } finally {
    closeDb();
  }
  const plain = getDb(path);
  const usedRecovery = readEncryptionSetting(plain.$client).usesRecoveryKey;
  if (usedRecovery) setBackupKey(plain, null, false);
  forgetKey(path, env);
}

/**
 * Lock the backups made before backups were encrypted, wherever they are.
 * Each one is replaced only after its locked copy has been test-restored.
 */
export async function lockOlderBackups(
  opts: ConvertOptions = {},
): Promise<{ locked: number; failed: { name: string; error: string }[] }> {
  const path = opts.databasePath ?? databasePath(opts.env);
  const db = getDb(path);
  const key = readEncryptionSetting(db.$client).current;
  if (!key) throw new Error('Backups aren’t encrypted.');
  const cfg = backupConfig(db, opts.env);
  const dirs = [
    ...new Set([cfg.dir, backupDir(opts.env), cfg.secondDir].filter((d) => d !== null)),
  ];
  let locked = 0;
  const failed: { name: string; error: string }[] = [];
  for (const old of dirs.flatMap((d) => listBackups(d)).filter((b) => !b.encrypted)) {
    const target = old.file + ENCRYPTED_SUFFIX;
    const part = `${target}.new`;
    try {
      await encryptBackupFile(old.file, part, key);
      await testRestore(part, {
        secrets: backupSecrets(db),
        scratch: `${path}.check-${process.pid}-${Date.now()}`,
      });
      // Pruning goes by the file's time, so keep it.
      const { atime, mtime } = statSync(old.file);
      utimesSync(part, atime, mtime);
      renameSync(part, target);
      rmSync(old.file);
      locked++;
    } catch (err) {
      rmSync(part, { force: true });
      failed.push({ name: old.name, error: (err as Error).message });
    }
  }
  // The copy an update keeps for undoing itself (crmctl, the Mac app) is the
  // database as it was then. Move it in with the backups, locked.
  const update = join(dirname(path), 'update');
  for (const name of ['pre-update', 'before-rollback']) {
    const file = join(update, name, basename(path));
    if (!existsSync(file) || isEncryptedDatabase(file)) continue;
    const target = join(cfg.dir, backupFileName(name, statSync(file).mtime) + ENCRYPTED_SUFFIX);
    try {
      // Brings in what its own -wal file still holds.
      const old = openFile(file);
      old.pragma('journal_mode = DELETE');
      old.close();
      forgetKnownKey(file);
      await encryptBackupFile(file, target, key);
      await testRestore(target, {
        secrets: backupSecrets(db),
        scratch: `${path}.check-${process.pid}-${Date.now()}`,
      });
      rmSync(join(update, name), { recursive: true, force: true });
      locked++;
    } catch (err) {
      rmSync(target, { force: true });
      failed.push({ name, error: (err as Error).message });
    }
  }
  return { locked, failed };
}

/** Would lockOlderBackups have anything to do? */
export function countUnlockedBackups(path = databasePath(), env?: NodeJS.ProcessEnv): number {
  const cfg = backupConfig(getDb(path), env);
  const dirs = new Set([cfg.dir, backupDir(env), cfg.secondDir].filter((d) => d !== null));
  return (
    [...dirs].flatMap((d) => listBackups(d)).filter((b) => !b.encrypted).length +
    ['pre-update', 'before-rollback'].filter((n) => {
      const file = join(dirname(path), 'update', n, basename(path));
      return existsSync(file) && !isEncryptedDatabase(file);
    }).length
  );
}

/**
 * Unencrypted working copies a crash may have left next to the database.
 * Run at start-up, before anything is served.
 */
export function clearScratchFiles(path = databasePath(), now = Date.now()): void {
  const dir = dirname(path);
  if (!existsSync(dir)) return;
  const scratch = new RegExp(
    `^${basename(path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(converting|decrypting|rollback|backup|check|restoring)\\b`,
  );
  for (const name of readdirSync(dir)) {
    if (!scratch.test(name)) continue;
    const file = join(dir, name);
    try {
      // A recent one may belong to another process that's still working.
      if (now - statSync(file).mtimeMs > 60 * 60 * 1000) rmSync(file, { force: true });
    } catch {
      /* gone already */
    }
  }
}
