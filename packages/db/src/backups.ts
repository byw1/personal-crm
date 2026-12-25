import Sqlite from 'better-sqlite3';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { BRAND } from '@crm/brand';
import { isDemo, closeDb, getDb, nativeBinding, type Database } from './client.js';
import { backupDir as defaultBackupDir, databasePath as defaultDatabasePath } from './paths.js';
import { backupFileName, backupTo, pruneBackups } from './backup.js';
import {
  ENCRYPTED_SUFFIX,
  decryptBackupFile,
  deriveBackupKey,
  encryptBackupFile,
  isEncryptedBackup,
  type BackupKey,
} from './backup-crypto.js';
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

export type BackupKind = 'nightly' | 'manual' | 'before-restore';

export interface BackupConfig {
  /** Folder backups go to. */
  dir: string;
  /** True when the folder was picked in Settings rather than the default. */
  custom: boolean;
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
  keep: 'backup.keep',
  hour: 'backup.hour',
  enabled: 'backup.enabled',
  last: 'backup.last',
  lastOk: 'backup.last_ok',
  lastRestore: 'backup.last_restore',
  encryption: 'backup.encryption',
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
    keep: Number.isInteger(keep) && keep! > 0 ? keep! : BACKUP_DEFAULTS.keep,
    hour: Number.isInteger(hour) && hour! >= 0 && hour! < 24 ? hour! : BACKUP_DEFAULTS.hour,
    enabled: enabled ?? BACKUP_DEFAULTS.enabled,
  };
}

export function saveBackupConfig(
  db: Database,
  patch: Partial<{ dir: string | null; keep: number; hour: number; enabled: boolean }>,
): void {
  if ('dir' in patch) setSetting(db, KEY.dir, patch.dir || undefined);
  if (patch.keep !== undefined) setSetting(db, KEY.keep, patch.keep);
  if (patch.hour !== undefined) setSetting(db, KEY.hour, patch.hour);
  if (patch.enabled !== undefined) setSetting(db, KEY.enabled, patch.enabled);
}

interface EncryptionSetting {
  current: BackupKey | null;
  /** Earlier passphrases' keys, so their backups still restore here. */
  previous: BackupKey[];
}

function encryptionSetting(db: Database): EncryptionSetting {
  const v = getSetting<EncryptionSetting>(db, KEY.encryption);
  return { current: v?.current ?? null, previous: v?.previous ?? [] };
}

/** Are new backups encrypted? */
export function backupsEncrypted(db: Database): boolean {
  return !!encryptionSetting(db).current;
}

/**
 * Turn backup encryption on (or change the passphrase) with `passphrase`, or
 * off with null. Only this machine keeps the derived key; old keys are kept
 * too, so existing backups go on restoring here without retyping.
 */
export function setBackupPassphrase(db: Database, passphrase: string | null): void {
  const cur = encryptionSetting(db);
  const previous = cur.current ? [cur.current, ...cur.previous] : cur.previous;
  setSetting(db, KEY.encryption, {
    current: passphrase ? deriveBackupKey(passphrase) : null,
    previous: previous.slice(0, 20),
  } satisfies EncryptionSetting);
}

function allKeys(db: Database): BackupKey[] {
  const e = encryptionSetting(db);
  return e.current ? [e.current, ...e.previous] : e.previous;
}

/** A scratch path next to the database, never in the (maybe synced) backup folder. */
function scratchPath(db: Database, tag: string): string {
  const name = db.$client.name;
  const base = name && name !== ':memory:' ? name : join(defaultBackupDir(), '..', 'crm.sqlite');
  return `${base}.${tag}-${process.pid}-${Date.now()}`;
}

/** The last run (failed or not) and the last good one. */
export function backupHistory(db: Database): {
  last: BackupRun | null;
  lastOk: BackupRun | null;
  lastRestore: { at: string; from: string; safetyCopy: string } | null;
} {
  return {
    last: getSetting<BackupRun>(db, KEY.last) ?? null,
    lastOk: getSetting<BackupRun>(db, KEY.lastOk) ?? null,
    lastRestore: getSetting(db, KEY.lastRestore) ?? null,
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
    const target = join(dir, backupFileName(kind));
    const key = encryptionSetting(db).current;
    let file: string;
    if (key) {
      // Plain copy in the data folder, encrypted into the backup folder: the
      // backup folder (an external drive, iCloud) never sees it unencrypted.
      const plain = scratchPath(db, 'backup');
      try {
        await backupTo(db.$client, plain);
        file = target + ENCRYPTED_SUFFIX;
        await encryptBackupFile(plain, file, key);
      } finally {
        rmQuiet(plain);
      }
    } else {
      file = await backupTo(db.$client, target);
    }
    pruneBackups(dir, kind === 'nightly' ? cfg.keep : 5, `-${kind}-`);
    run = {
      kind,
      ok: true,
      at: new Date().toISOString(),
      file,
      sizeBytes: statSync(file).size,
      durationMs: Date.now() - started,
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
  } catch {
    /* recording is a nicety */
  }
  return run;
}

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
      label === 'nightly' || label === 'manual' || label === 'before-restore'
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
    if (isDemo()) throw new Error('The demo has no backups.');
    sqlite = new Sqlite(file, {
      readonly: true,
      fileMustExist: true,
      nativeBinding: nativeBinding(),
    });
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
    const people = has('people')
      ? (
          sqlite.prepare('select count(*) as n from people where deleted_at is null').get() as {
            n: number;
          }
        ).n
      : null;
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
    await decryptBackupFile(file, plain, {
      keys: allKeys(getDb(dbPath)),
      passphrase: opts.passphrase,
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
  const keys = allKeys(db);

  const swapIn = (source: string) => {
    closeDb();
    const tmp = `${dbPath}.restoring`;
    copyFileSync(source, tmp);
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
        await decryptBackupFile(safety.file, plain, { keys });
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
