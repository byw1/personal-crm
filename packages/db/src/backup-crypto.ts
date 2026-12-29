import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Passphrase encryption for backup files, so a backup on an external drive
 * or in iCloud Drive is useless to whoever finds it.
 *
 * File layout (`*.sqlite.enc`):
 *
 *   "CRMBAK01" (8 bytes) | salt (16) | iv (12) | AES-256-GCM ciphertext | tag (16)
 *
 * The key is scrypt(passphrase, salt). The salt is per passphrase, not per
 * file, so this machine can keep the derived key and encrypt nightly without
 * asking; a backup taken to another machine needs the passphrase typed in.
 * GCM's tag means a wrong passphrase or a damaged file is refused, never
 * restored as garbage.
 */

const MAGIC = Buffer.from('CRMBAK01');
const SALT = 16;
const IV = 12;
const TAG = 16;
const HEADER = MAGIC.length + SALT + IV;
// scrypt cost: ~100 ms and 32 MB on a Mac mini; slows down guessing.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const ENCRYPTED_SUFFIX = '.enc';
export const MIN_PASSPHRASE_LENGTH = 12;

export interface BackupKey {
  /** base64 */
  salt: string;
  /** base64, the 32-byte derived key */
  key: string;
}

export function deriveBackupKey(passphrase: string, salt?: Buffer): BackupKey {
  const s = salt ?? randomBytes(SALT);
  const key = scryptSync(passphrase.normalize('NFKC'), s, 32, SCRYPT);
  return { salt: s.toString('base64'), key: key.toString('base64') };
}

/** Does this file start like an encrypted backup? */
export function isEncryptedBackup(file: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const head = Buffer.alloc(MAGIC.length);
    return readSync(fd, head, 0, head.length, 0) === head.length && head.equals(MAGIC);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The salt an encrypted backup was made with, to pick the right key. */
export function backupSalt(file: string): string | null {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(HEADER);
    if (readSync(fd, head, 0, HEADER, 0) !== HEADER) return null;
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) return null;
    return head.subarray(MAGIC.length, MAGIC.length + SALT).toString('base64');
  } finally {
    closeSync(fd);
  }
}

/** `src` is a file, or its contents in pieces. `dst` appears only once it's complete. */
export async function encryptBackupFile(
  src: string | AsyncIterable<Buffer>,
  dst: string,
  k: BackupKey,
): Promise<void> {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(k.key, 'base64'), iv);
  const part = `${dst}.part`;
  try {
    const out = createWriteStream(part, { mode: 0o600 });
    out.write(Buffer.concat([MAGIC, Buffer.from(k.salt, 'base64'), iv]));
    await pipeline(typeof src === 'string' ? createReadStream(src) : src, cipher, out, {
      end: false,
    });
    await new Promise<void>((resolve, reject) => {
      out.on('error', reject);
      out.end(cipher.getAuthTag(), () => resolve());
    });
    renameSync(part, dst);
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
}

export class BackupPassphraseError extends Error {
  constructor(message = 'That passphrase doesn’t open this backup.') {
    super(message);
    this.name = 'BackupPassphraseError';
  }
}

/** Decrypt a backup into memory. For small ones: see backup-check.ts. */
export async function decryptBackupBytes(
  src: string,
  opts: { keys?: BackupKey[]; passphrases?: string[] },
): Promise<Buffer> {
  let chunks: Buffer[] = [];
  await decryptBackupFile(
    src,
    () => {
      chunks = [];
      return new Writable({
        write(chunk: Buffer, _enc, done) {
          chunks.push(chunk);
          done();
        },
      });
    },
    opts,
  );
  return Buffer.concat(chunks);
}

/**
 * Decrypt to `dst` (a path, or a new stream for each key tried) with the first key whose salt matches the file, or with
 * one of `passphrases`. Throws BackupPassphraseError when none opens it.
 */
export async function decryptBackupFile(
  src: string,
  dst: string | (() => Writable),
  opts: { keys?: BackupKey[]; passphrases?: string[] },
): Promise<void> {
  const size = statSync(src).size;
  if (size < HEADER + TAG) throw new BackupPassphraseError('This backup file is incomplete.');
  const fd = openSync(src, 'r');
  const head = Buffer.alloc(HEADER);
  const tag = Buffer.alloc(TAG);
  try {
    readSync(fd, head, 0, HEADER, 0);
    readSync(fd, tag, 0, TAG, size - TAG);
  } finally {
    closeSync(fd);
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupPassphraseError('This isn’t an encrypted backup.');
  }
  const salt = head.subarray(MAGIC.length, MAGIC.length + SALT);
  const iv = head.subarray(MAGIC.length + SALT, HEADER);

  const candidates: Buffer[] = [];
  for (const k of opts.keys ?? []) {
    const s = Buffer.from(k.salt, 'base64');
    if (s.length === salt.length && timingSafeEqual(s, salt)) {
      candidates.push(Buffer.from(k.key, 'base64'));
    }
  }
  for (const passphrase of opts.passphrases ?? []) {
    candidates.push(Buffer.from(deriveBackupKey(passphrase, salt).key, 'base64'));
  }
  if (candidates.length === 0) {
    throw new BackupPassphraseError(
      'This backup was encrypted with a different passphrase. Type it in to restore.',
    );
  }

  let last: unknown;
  for (const key of candidates) {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    try {
      await pipeline(
        createReadStream(src, { start: HEADER, end: size - TAG - 1 }),
        decipher,
        typeof dst === 'string' ? createWriteStream(dst, { mode: 0o600 }) : dst(),
      );
      return;
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error && /auth/i.test(last.message)
    ? new BackupPassphraseError()
    : (last ?? new BackupPassphraseError());
}
