import { spawnSync } from 'node:child_process';
import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { STABLE } from '@crm/brand';

/**
 * The key to an encrypted database, and where this machine keeps it.
 *
 * There is one secret, the **recovery key**: 160 random bits written as eight
 * groups of four letters and digits. The database's own key is derived from
 * it, and so is the key backups are locked with when no passphrase was picked.
 * Whoever has it can open the data anywhere; the machine keeps a copy so
 * starting up needs nobody.
 *
 * That copy never sits in the data folder, because then copying the folder
 * would copy the key too. In order:
 *
 * 1. `CRM_DATABASE_KEY`, or a file named by `CRM_DATABASE_KEY_FILE` (Docker).
 * 2. The macOS Keychain, when the CRM runs in someone's login session.
 * 3. A private file in `~/.config/personal-crm`. Used on Linux, and by the Mac
 *    service that starts before anyone signs in, when the Keychain is locked.
 *
 * A container's own disk goes away with the container, so there only (1) counts.
 */

export type KeyPlace = 'environment' | 'keychain' | 'file';

export interface FoundKey {
  recoveryKey: string;
  place: KeyPlace;
}

// ─── The recovery key ─────────────────────────────────────────────────────────

/** Crockford's base 32: no I, L, O or U, so it survives being written down. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const KEY_CHARS = 32;

export function newRecoveryKey(): string {
  // 256 is a multiple of 32, so every letter is equally likely.
  const chars = [...randomBytes(KEY_CHARS)].map((b) => ALPHABET[b % 32]!);
  return groups(chars.join(''));
}

const groups = (s: string) => s.match(/.{4}/g)!.join('-');

/** What someone typed, as the exact key, or null when it can't be one. */
export function parseRecoveryKey(text: string): string | null {
  const s = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === KEY_CHARS && [...s].every((c) => ALPHABET.includes(c)) ? groups(s) : null;
}

/** The 32-byte database key, as hex. The recovery key is random, so no slow hash is needed. */
export function databaseKeyHex(recoveryKey: string): string {
  const exact = parseRecoveryKey(recoveryKey);
  if (!exact) throw new Error('That isn’t a recovery key.');
  const raw = hkdfSync('sha256', exact.replace(/-/g, ''), '', 'personal-crm database key v1', 32);
  return Buffer.from(raw).toString('hex');
}

// ─── Is a file encrypted? ─────────────────────────────────────────────────────

const PLAIN_HEADER = 'SQLite format 3\0';

/** An existing, non-empty database file that doesn't start as SQLite files do. */
export function isEncryptedDatabase(path: string): boolean {
  if (path === ':memory:') return false;
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const head = Buffer.alloc(16);
    const n = readSync(fd, head, 0, 16, 0);
    return n > 0 && head.subarray(0, n).toString('latin1') !== PLAIN_HEADER.slice(0, n);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// ─── Where this machine keeps it ──────────────────────────────────────────────

const SERVICE = `${STABLE.dataDirName}-database`;

const inContainer = (env: NodeJS.ProcessEnv) =>
  existsSync('/.dockerenv') || env.CRM_DATA_DIR === '/data';

function environmentKey(env: NodeJS.ProcessEnv): string | null {
  const direct = env.CRM_DATABASE_KEY?.trim();
  const file = env.CRM_DATABASE_KEY_FILE?.trim();
  let text = direct;
  if (!text && file) {
    try {
      text = readFileSync(file, 'utf8').trim();
    } catch (err) {
      throw new Error(`Couldn’t read CRM_DATABASE_KEY_FILE: ${(err as Error).message}`);
    }
  }
  if (!text) return null;
  const key = parseRecoveryKey(text);
  if (!key) {
    throw new Error(
      'CRM_DATABASE_KEY isn’t a recovery key. It should be eight groups of four letters and digits.',
    );
  }
  return key;
}

/** One key per database, so a second CRM on this machine doesn't take over the first one's. */
function keyFile(databasePath: string, env: NodeJS.ProcessEnv): string {
  const base = env.CRM_KEY_DIR?.trim() || join(homedir(), '.config', STABLE.dataDirName);
  const id = createHash('sha256').update(resolve(databasePath)).digest('hex').slice(0, 12);
  return join(base, `database-${id}.key`);
}

const security = (args: string[], input?: string) =>
  spawnSync('/usr/bin/security', args, { encoding: 'utf8', timeout: 15_000, input });

/** Tests and unusual setups pick the file with CRM_KEY_DIR. */
const hasKeychain = (env: NodeJS.ProcessEnv) =>
  process.platform === 'darwin' && !env.CRM_KEY_DIR?.trim();

/** In a login session the Keychain is open. A service started at boot has none. */
const inLoginSession = () =>
  spawnSync('/bin/launchctl', ['managername'], {
    encoding: 'utf8',
    timeout: 5000,
  }).stdout?.trim() === 'Aqua';

function readKeychain(databasePath: string): string | null {
  const r = security(['find-generic-password', '-s', SERVICE, '-a', resolve(databasePath), '-w']);
  return r.status === 0 ? parseRecoveryKey(r.stdout) : null;
}

function writeKeychain(databasePath: string, key: string): boolean {
  const account = resolve(databasePath);
  if (/["\\\n]/.test(account)) return false;
  // Commands on stdin: arguments would show the key in the process list.
  security(['-i'], `add-generic-password -U -s "${SERVICE}" -a "${account}" -w "${key}"\n`);
  return readKeychain(databasePath) === key;
}

function readKeyFile(databasePath: string, env: NodeJS.ProcessEnv): string | null {
  try {
    return parseRecoveryKey(readFileSync(keyFile(databasePath, env), 'utf8'));
  } catch {
    return null;
  }
}

function writeKeyFile(databasePath: string, key: string, env: NodeJS.ProcessEnv): boolean {
  const file = keyFile(databasePath, env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${key}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  return readKeyFile(databasePath, env) === key;
}

/** Every key this machine has for the database, the likeliest first. */
export function storedKeys(databasePath: string, env: NodeJS.ProcessEnv = process.env): FoundKey[] {
  const out: FoundKey[] = [];
  const add = (place: KeyPlace, recoveryKey: string | null) => {
    if (recoveryKey) out.push({ place, recoveryKey });
  };
  add('environment', environmentKey(env));
  if (hasKeychain(env)) add('keychain', readKeychain(databasePath));
  add('file', readKeyFile(databasePath, env));
  return out;
}

/** Can the app keep a key by itself here? In a container only the environment can. */
export const canStoreKey = (env: NodeJS.ProcessEnv = process.env) =>
  !!env.CRM_KEY_DIR?.trim() || !inContainer(env);

/** The key given to this copy through its environment, if any. */
export const keyFromEnvironment = (env: NodeJS.ProcessEnv = process.env) => environmentKey(env);

/**
 * Keep the key on this machine and read it back. Throws unless it's really
 * there: nothing is ever encrypted with a key that wasn't saved.
 */
export function storeKey(
  databasePath: string,
  recoveryKey: string,
  env: NodeJS.ProcessEnv = process.env,
): KeyPlace {
  const key = parseRecoveryKey(recoveryKey);
  if (!key) throw new Error('That isn’t a recovery key.');
  if (environmentKey(env) === key) return 'environment';
  if (!canStoreKey(env)) {
    throw new Error(
      'In Docker the key has to come from outside the container. Set CRM_DATABASE_KEY in the .env ' +
        'file next to docker-compose.yml, then run docker compose up -d.',
    );
  }
  if (hasKeychain(env) && inLoginSession() && writeKeychain(databasePath, key)) return 'keychain';
  if (writeKeyFile(databasePath, key, env)) return 'file';
  throw new Error('Couldn’t save the key on this machine.');
}

/** Forget the machine's copy, once the database isn't encrypted any more. */
export function forgetKey(databasePath: string, env: NodeJS.ProcessEnv = process.env): void {
  if (hasKeychain(env)) {
    security(['delete-generic-password', '-s', SERVICE, '-a', resolve(databasePath)]);
  }
  rmSync(keyFile(databasePath, env), { force: true });
}
