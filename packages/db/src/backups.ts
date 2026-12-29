import type Sqlite from 'better-sqlite3';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { BRAND } from '@crm/brand';
import { closeDb, getDb, type Database } from './client.js';
import { backupDir as defaultBackupDir, databasePath as defaultDatabasePath } from './paths.js';
import { backupFileName, pruneBackups, writeBackup } from './backup.js';
import {
  decryptBackupFile,
  deriveBackupKey,
  isEncryptedBackup,
  type BackupKey,
} from './backup-crypto.js';
import {
  ENCRYPTION_SETTING,
  readEncryptionSetting,
  recoveryKeyOf,
  type EncryptionSetting,
} from './backup-key.js';
import type { BackupCheck } from './backup-check.js';
import { convertCopy } from './convert.js';
import { parseRecoveryKey } from './database-key.js';
import { forgetKnownKey, openFile } from './driver.js';
import { getSetting, setSetting } from './settings.js';
import { upgradeDatabase } from './upgrade.js';

/**
 * Scheduled backups, the list of backups on disk, and restoring one.
 *
 * A backup is a normal SQLite file taken with the online backup API, so it is
 * consistent even while the app writes. Nightly backups rotate (the newest
 * `keep` stay); manual, pre-upgrade and pre-restore backups each rotate on
 * their own and never push nightly ones out.
 */

export type BackupKind = 'nightly' | 'manual' | 'before-restore' | 'before-encryption';

export interface BackupConfig {
  /** Folder backups go to. */
  dir: string;
  /** True when the folder was picked in Settings rather than the default. */
  custom: boolean;
  /** A second folder that gets a copy of every nightly and manual backup. */
  secondDir: string | null;
  /** Nightly backups to keep. */
  keep: number;
  /** Local hour (0–23) after which the nightly backup runs. */
  hour: number;
  enabled: boolean;
}

export interface BackupRun {
  kind: BackupKind;
  ok: boolean;
  /** ISO time the run finished. */
  at: string;
  file?: string;
  sizeBytes?: number;
  durationMs?: number;
  error?: string;
  /** People in the data when it was taken, for the test restore to compare with. */
  people?: number;
  /** The copy in the second folder. A failure there doesn't undo the backup. */
  second?: { dir: string; ok: boolean; error?: string };
}

export interface BackupFile {
  file: string;
  name: string;
  /** Locked with a passphrase (`.sqlite.enc`). */
  encrypted: boolean;
  kind: BackupKind | 'upgrade' | 'other';
  at: string;
  sizeBytes: number;
}

export const BACKUP_DEFAULTS = { keep: 14, hour: 3, enabled: true } as const;

const KEY = {
  dir: 'backup.dir',
  secondDir: 'backup.second_dir',
  secondOk: 'backup.second_last_ok',
  check: 'backup.check',
  keep: 'backup.keep',
  hour: 'backup.hour',
  enabled: 'backup.enabled',
  last: 'backup.last',
  lastOk: 'backup.last_ok',
  lastRestore: 'backup.last_restore',
  encryption: ENCRYPTION_SETTING,
} as const;

/** Settings keys that describe this machine, not the data: kept across a restore. */
const MACHINE_KEYS = Object.values(KEY);

export function backupConfig(db: Database, env: NodeJS.ProcessEnv = process.env): BackupConfig {
  const dir = getSetting<string>(db, KEY.dir);
  const keep = getSetting<number>(db, KEY.keep);
  const hour = getSetting<number>(db, KEY.hour);
  const enabled = getSetting<boolean>(db, KEY.enabled);
  return {
    dir: dir || defaultBackupDir(env),
    custom: !!dir,
    secondDir: getSetting<string>(db, KEY.secondDir) || null,
    keep: Number.isInteger(keep) && keep! > 0 ? keep! : BACKUP_DEFAULTS.keep,
    hour: Number.isInteger(hour) && hour! >= 0 && hour! < 24 ? hour! : BACKUP_DEFAULTS.hour,
    enabled: enabled ?? BACKUP_DEFAULTS.enabled,
  };
}

export function saveBackupConfig(
  db: Database,
  patch: Partial<{
    dir: string | null;
    secondDir: string | null;
    keep: number;
    hour: number;
    enabled: boolean;
  }>,
): void {
  if ('dir' in patch) setSetting(db, KEY.dir, patch.dir || undefined);
  if ('secondDir' in patch && (patch.secondDir || null) !== backupConfig(db).secondDir) {
    setSetting(db, KEY.secondDir, patch.secondDir || undefined);
    setSetting(db, KEY.secondOk, undefined);
  }
  if (patch.keep !== undefined) setSetting(db, KEY.keep, patch.keep);
  if (patch.hour !== undefined) setSetting(db, KEY.hour, patch.hour);
  if (patch.enabled !== undefined) setSetting(db, KEY.enabled, patch.enabled);
}

/** Are new backups encrypted? Always, once the database itself is. */
export function backupsEncrypted(db: Database): boolean {
  return !!readEncryptionSetting(db.$client).current || !!recoveryKeyOf(db.$client);
}

/** Do backups open with the recovery key, rather than a passphrase someone picked? */
export function backupsUseRecoveryKey(db: Database): boolean {
  const { current, usesRecoveryKey } = readEncryptionSetting(db.$client);
  return current ? !!usesRecoveryKey : !!recoveryKeyOf(db.$client);
}

/**
 * Turn backup encryption on (or change the passphrase) with `passphrase`, or
 * off with null. Only this machine keeps the derived key; old keys are kept
 * too, so existing backups go on restoring here without retyping. While the
 * database is encrypted, "off" means locked with its recovery key instead.
 */
export function setBackupPassphrase(db: Database, passphrase: string | null): void {
  if (passphrase) return setBackupKey(db, passphrase, false);
  setBackupKey(db, recoveryKeyOf(db.$client), true);
}

/** Lock new backups with `secret` (null: leave them plain), keeping the keys of earlier ones. */
export function setBackupKey(db: Database, secret: string | null, isRecoveryKey: boolean): void {
  const cur = readEncryptionSetting(db.$client);
  const previous = cur.current ? [cur.current, ...cur.previous] : cur.previous;
  setSetting(db, KEY.encryption, {
    current: secret ? deriveBackupKey(secret) : null,
    previous: previous.slice(0, 20),
    usesRecoveryKey: !!secret && isRecoveryKey,
  } satisfies EncryptionSetting);
}

/** Everything this machine can open its own backups with. */
export function backupSecrets(db: Database): { keys: BackupKey[]; passphrases: string[] } {
  const e = readEncryptionSetting(db.$client);
  const recovery = recoveryKeyOf(db.$client);
  return {
    keys: e.current ? [e.current, ...e.previous] : e.previous,
    passphrases: recovery ? [recovery] : [],
  };
}

/** The last run (failed or not) and the last good one. */
export function backupHistory(db: Database): {
  last: BackupRun | null;
  lastOk: BackupRun | null;
  lastRestore: { at: string; from: string; safetyCopy: string } | null;
  /** When the second folder last got a copy. */
  secondOkAt: string | null;
  /** The last test restore. */
  check: BackupCheck | null;
} {
  return {
    last: getSetting<BackupRun>(db, KEY.last) ?? null,
    lastOk: getSetting<BackupRun>(db, KEY.lastOk) ?? null,
    lastRestore: getSetting(db, KEY.lastRestore) ?? null,
    secondOkAt: getSetting<string>(db, KEY.secondOk) ?? null,
    check: getSetting<BackupCheck>(db, KEY.check) ?? null,
  };
}

/**
 * Can the app write to `dir`? Creates it if needed and writes a probe file.
 * Returns a message a person can act on, or null when it's fine.
 */
export function checkBackupDir(dir: string): string | null {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    const probe = join(dir, `.${BRAND.slug}-write-test`);
    writeFileSync(probe, 'ok');
    unlinkSync(probe);
    return null;
  } catch (err) {
    return describeFsError(err, dir);
  }
}

/** Turn a filesystem error into advice. macOS privacy blocks look like EPERM. */
export function describeFsError(err: unknown, path: string): string {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === 'EPERM' && process.platform === 'darwin') {
    return (
      `macOS blocked access to ${path}. Open System Settings → Privacy & Security → ` +
      `Full Disk Access, add ${process.execPath}, then try again.`
    );
  }
  if (code === 'EACCES' || code === 'EPERM') return `No permission to write to ${path}.`;
  if (code === 'ENOENT') return `${path} doesn't exist (is the drive plugged in?).`;
  if (code === 'EROFS') return `${path} is read-only.`;
  if (code === 'ENOSPC') return `The disk holding ${path} is full.`;
  return `${path}: ${(err as Error)?.message ?? String(err)}`;
}

/**
 * Take a backup now, rotate, and record the result in Settings. Never throws:
 * a failed run is recorded and returned with `ok: false`.
 */
export async function runBackup(
  db: Database,
  kind: BackupKind,
  opts: { dir?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<BackupRun> {
  const cfg = backupConfig(db, opts.env);
  const dir = opts.dir ?? cfg.dir;
  const started = Date.now();
  let run: BackupRun;
  try {
    const problem = checkBackupDir(dir);
    if (problem) throw new Error(problem);
    const file = await writeBackup(db.$client, join(dir, backupFileName(kind)));
    const keep = kind === 'nightly' ? cfg.keep : 5;
    pruneBackups(dir, keep, `-${kind}-`);
    const second =
      cfg.secondDir && !opts.dir && (kind === 'nightly' || kind === 'manual')
        ? await copyToSecond(file, cfg.secondDir, keep, `-${kind}-`)
        : undefined;
    run = {
      kind,
      ok: true,
      at: new Date().toISOString(),
      file,
      sizeBytes: statSync(file).size,
      durationMs: Date.now() - started,
      people: countPeople(db.$client) ?? undefined,
      ...(second ? { second } : {}),
    };
  } catch (err) {
    run = {
      kind,
      ok: false,
      at: new Date().toISOString(),
      durationMs: Date.now() - started,
      error: (err as Error)?.message ?? String(err),
    };
  }
  try {
    setSetting(db, KEY.last, run);
    if (run.ok) setSetting(db, KEY.lastOk, run);
    if (run.second?.ok) setSetting(db, KEY.secondOk, run.at);
  } catch {
    /* recording is a nicety */
  }
  return run;
}

/** Copy a finished backup to the second folder, and read it back to be sure. */
async function copyToSecond(
  file: string,
  dir: string,
  keep: number,
  label: string,
): Promise<NonNullable<BackupRun['second']>> {
  const target = join(dir, basename(file));
  const part = `${target}.part`;
  try {
    const problem = checkBackupDir(dir);
    if (problem) throw new Error(problem);
    await copyFile(file, part);
    const [a, b] = await Promise.all([sha256(file), sha256(part)]);
    if (a !== b) throw new Error(`The copy in ${dir} doesn't match the original.`);
    renameSync(part, target);
    pruneBackups(dir, keep, label);
    return { dir, ok: true };
  } catch (err) {
    rmQuiet(part);
    return { dir, ok: false, error: (err as Error)?.message ?? String(err) };
  }
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** People not in the trash, or null in a database from before there were any. */
export function countPeople(sqlite: Sqlite.Database): number | null {
  try {
    return (
      sqlite.prepare('select count(*) as n from people where deleted_at is null').get() as {
        n: number;
      }
    ).n;
  } catch {
    return null;
  }
}

/** Keep the result of a test restore, for Settings and the next one's timing. */
export const saveBackupCheck = (db: Database, check: BackupCheck) =>
  setSetting(db, KEY.check, check);

/**
 * Is the nightly backup due? Once the local clock is past `hour`, a day
 * without a good backup is due. A Mac that slept through the night catches
 * up when it wakes, and one that never got a backup gets one straight away.
 */
export function isBackupDue(lastOkAt: Date | null, hour: number, now = new Date()): boolean {
  if (!lastOkAt) return true;
  const todaysSlot = new Date(now);
  todaysSlot.setHours(hour, 0, 0, 0);
  const slot =
    now >= todaysSlot ? todaysSlot : new Date(todaysSlot.getTime() - 24 * 60 * 60 * 1000);
  return lastOkAt < slot;
}

const NAME_RE = new RegExp(
  `^${BRAND.slug}-(.+)-(\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z)\\.sqlite(\\.enc)?$`,
);

function rmQuiet(file: string) {
  try {
    unlinkSync(file);
  } catch {
    /* not there */
  }
}

/** Backups in `dir`, newest first. Unreadable folders give an empty list. */
export function listBackups(dir: string): BackupFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: BackupFile[] = [];
  for (const name of names) {
    const m = NAME_RE.exec(name);
    if (!m) continue;
    const file = join(dir, name);
    let size = 0;
    try {
      size = statSync(file).size;
    } catch {
      continue;
    }
    const label = m[1]!;
    const stamp = m[2]!.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, 'T$1:$2:$3.$4Z');
    const kind: BackupFile['kind'] =
      label === 'nightly' ||
      label === 'manual' ||
      label === 'before-restore' ||
      label === 'before-encryption'
        ? label
        : label.includes('-to-')
          ? 'upgrade'
          : 'other';
    out.push({
      file,
      name,
      kind,
      encrypted: !!m[3],
      at: new Date(stamp).toISOString(),
      sizeBytes: size,
    });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

/**
 * The migrations shipped with this package. Next.js can move this module's
 * code into its own chunks, so look next to the compiled file first, then
 * from the places the app is started from (repo root, apps/web).
 */
export function migrationsFolder(): string {
  const candidates = [
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
    join(process.cwd(), 'packages', 'db', 'migrations'),
    join(process.cwd(), '..', '..', 'packages', 'db', 'migrations'),
  ];
  try {
    const entry = createRequire(import.meta.url).resolve('@crm/db');
    candidates.splice(1, 0, join(dirname(entry), '..', 'migrations'));
  } catch {
    /* not resolvable from here */
  }
  return candidates.find((c) => existsSync(join(c, 'meta', '_journal.json'))) ?? candidates[0]!;
}

export interface BackupInspection {
  ok: boolean;
  error?: string;
  migrations: number;
  people: number | null;
  /** Newer than this build: can't be restored by it. */
  newer: boolean;
}

/** Open a backup read-only and check it is an intact CRM database. */
export function inspectBackup(file: string, migrations = migrationsFolder()): BackupInspection {
  let sqlite: Sqlite.Database | undefined;
  try {
    sqlite = openFile(file, { readonly: true, fileMustExist: true });
    const check = sqlite.pragma('quick_check', { simple: true });
    if (check !== 'ok') throw new Error(`the file is damaged (${String(check)})`);
    const has = (t: string) =>
      !!sqlite!.prepare(`select 1 from sqlite_master where type='table' and name=?`).get(t);
    if (!has('__drizzle_migrations') || !has('app_settings')) {
      throw new Error(`it isn't a ${BRAND.name} database`);
    }
    const row = sqlite
      .prepare('select count(*) as n, max(created_at) as last from __drizzle_migrations')
      .get() as { n: number; last: number | null };
    const shipped = readMigrationFiles({ migrationsFolder: migrations });
    const newer = Number(row.last ?? 0) > (shipped.at(-1)?.folderMillis ?? 0);
    const people = countPeople(sqlite);
    if (newer) {
      return {
        ok: false,
        newer,
        migrations: row.n,
        people,
        error: `it was made by a newer version of ${BRAND.name}. Update first, then restore it.`,
      };
    }
    return { ok: true, newer, migrations: row.n, people };
  } catch (err) {
    return {
      ok: false,
      newer: false,
      migrations: 0,
      people: null,
      error: (err as Error)?.message ?? String(err),
    };
  } finally {
    sqlite?.close();
    forgetKnownKey(file);
  }
}

export class RestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RestoreError';
  }
}

/**
 * Replace the live database with a backup, while the app keeps running.
 *
 * 1. Check the backup opens, is intact, and isn't from a newer version.
 * 2. Back up the current database (`before-restore`), so a restore can itself
 *    be undone from the same list.
 * 3. Close the connection, swap the file in, and run the upgrade, so an older
 *    backup comes forward to this version's schema.
 * 4. Carry over this machine's backup settings, which aren't part of the data.
 *
 * If anything fails after the swap, the pre-restore copy goes back.
 */
export async function restoreFromBackup(
  file: string,
  opts: {
    databasePath?: string;
    migrationsFolder?: string;
    env?: NodeJS.ProcessEnv;
    /** For an encrypted backup made with a passphrase this machine doesn't know. */
    passphrase?: string;
  } = {},
): Promise<{ safetyCopy: string; people: number | null }> {
  const dbPath = opts.databasePath ?? defaultDatabasePath(opts.env);
  if (!existsSync(file)) throw new RestoreError(`${basename(file)} isn't there any more.`);
  if (!isEncryptedBackup(file)) return restorePlain(file, file, dbPath, opts);
  const plain = `${dbPath}.decrypting-${process.pid}-${Date.now()}`;
  try {
    const known = backupSecrets(getDb(dbPath));
    // A recovery key typed without its dashes, or in lower case, still counts.
    const typed = opts.passphrase ? [opts.passphrase, parseRecoveryKey(opts.passphrase)] : [];
    await decryptBackupFile(file, plain, {
      keys: known.keys,
      passphrases: [...known.passphrases, ...typed.filter((t) => t !== null)],
    });
    return await restorePlain(plain, file, dbPath, opts);
  } finally {
    rmQuiet(plain);
  }
}

async function restorePlain(
  file: string,
  original: string,
  dbPath: string,
  opts: { migrationsFolder?: string; env?: NodeJS.ProcessEnv },
): Promise<{ safetyCopy: string; people: number | null }> {
  const migrations = opts.migrationsFolder ?? migrationsFolder();
  const inspection = inspectBackup(file, migrations);
  if (!inspection.ok)
    throw new RestoreError(`Can't restore ${basename(original)}: ${inspection.error}`);

  const db = getDb(dbPath);
  const safety = await runBackup(db, 'before-restore', { env: opts.env });
  if (!safety.ok || !safety.file) {
    throw new RestoreError(
      `Couldn't back up the current data first, so nothing was changed: ${safety.error}`,
    );
  }
  const keep = Object.fromEntries(MACHINE_KEYS.map((k) => [k, getSetting(db, k)]));
  const secrets = backupSecrets(db);
  // An encrypted database stays encrypted, whatever the backup was.
  const recovery = recoveryKeyOf(db.$client);

  const swapIn = (source: string) => {
    closeDb();
    const tmp = `${dbPath}.restoring`;
    copyFileSync(source, tmp);
    try {
      if (recovery) convertCopy(tmp, null, recovery);
    } catch (err) {
      rmQuiet(tmp);
      throw err;
    }
    for (const suffix of ['-wal', '-shm']) {
      try {
        unlinkSync(dbPath + suffix);
      } catch {
        /* not there */
      }
    }
    renameSync(tmp, dbPath);
  };

  try {
    swapIn(file);
    await upgradeDatabase({
      databasePath: dbPath,
      migrationsFolder: migrations,
      backupDir: null,
      log: () => {},
    });
  } catch (err) {
    if (isEncryptedBackup(safety.file)) {
      const plain = `${dbPath}.rollback-${process.pid}-${Date.now()}`;
      try {
        await decryptBackupFile(safety.file, plain, secrets);
        swapIn(plain);
      } finally {
        rmQuiet(plain);
      }
    } else {
      swapIn(safety.file);
    }
    getDb(dbPath);
    throw new RestoreError(
      `The restore failed, so your data was put back as it was: ${(err as Error)?.message ?? err}`,
    );
  }

  const restored = getDb(dbPath);
  for (const [k, v] of Object.entries(keep)) setSetting(restored, k, v);
  setSetting(restored, KEY.lastRestore, {
    at: new Date().toISOString(),
    from: basename(original),
    safetyCopy: safety.file,
  });
  return { safetyCopy: safety.file, people: inspection.people };
}
