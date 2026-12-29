import type Sqlite from 'better-sqlite3';
import { createDecipheriv, createHmac, pbkdf2Sync, timingSafeEqual } from 'node:crypto';
import { closeSync, fstatSync, openSync, read, statSync } from 'node:fs';
import { promisify } from 'node:util';
import { databaseKeyHex } from './database-key.js';
import { openFile } from './driver.js';

/**
 * Reading an encrypted database as a plain one, a page at a time.
 *
 * SQLite's backup API can't copy from an encrypted database to a plain one,
 * and going through a plain file on disk would leave behind exactly what
 * encryption is there to prevent. So a backup reads the live file's pages,
 * decrypts them here and passes them straight to the backup's own encryption.
 * Memory stays flat however large the database is, and the app keeps running.
 *
 * SQLCipher 4 page (4096 bytes): [data 4016][IV 16][HMAC-SHA512 64]. The first
 * page starts with a 16-byte salt where SQLite's own header text would be. The
 * HMAC covers data, IV and page number, so a damaged or swapped page is
 * refused. The last 80 bytes of each page stay reserved in the plain copy, which
 * SQLite allows.
 */
const PAGE = 4096;
const IV = 16;
const MAC = 64;
const RESERVED = IV + MAC;
const SALT = 16;
/** 1 MB at a time: a few milliseconds of work between turns of the event loop. */
const CHUNK_PAGES = 256;

const readAt = promisify(read);

function pageDecryptor(recoveryKey: string, salt: Buffer) {
  const key = Buffer.from(databaseKeyHex(recoveryKey), 'hex');
  const macSalt = Buffer.from(salt.map((b) => b ^ 0x3a));
  const macKey = pbkdf2Sync(key, macSalt, 2, 32, 'sha512');
  const number = Buffer.alloc(4);
  return (page: Buffer, pageNumber: number): Buffer => {
    const from = pageNumber === 1 ? SALT : 0;
    const iv = page.subarray(PAGE - RESERVED, PAGE - MAC);
    number.writeUInt32LE(pageNumber);
    const mac = createHmac('sha512', macKey)
      .update(page.subarray(from, PAGE - MAC))
      .update(number)
      .digest();
    if (!timingSafeEqual(mac, page.subarray(PAGE - MAC))) {
      throw new Error(`page ${pageNumber} of the database is damaged`);
    }
    const out = Buffer.alloc(PAGE);
    const cipher = createDecipheriv('aes-256-cbc', key, iv).setAutoPadding(false);
    cipher.update(page.subarray(from, PAGE - RESERVED)).copy(out, from);
    cipher.final();
    if (pageNumber === 1) {
      out.write('SQLite format 3\0', 0, 'latin1');
      // 18 and 19 say "WAL"; the copy has no WAL file.
      out[18] = out[19] = 1;
    }
    return out;
  };
}

/**
 * A second connection holding the main file still.
 *
 * With the WAL emptied into the main file and a reader that started from
 * there, SQLite won't write to the main file until the reader is done: new
 * changes wait in the WAL. The app goes on reading and writing meanwhile.
 */
async function holdStill(sqlite: Sqlite.Database): Promise<Sqlite.Database> {
  const wal = `${sqlite.name}-wal`;
  for (let i = 0; i < 100; i++) {
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    const reader = openFile(sqlite.name, { readonly: true, fileMustExist: true });
    reader.exec('BEGIN');
    reader.prepare('select count(*) from sqlite_master').get();
    if ((statSync(wal, { throwIfNoEntry: false })?.size ?? 0) === 0) return reader;
    reader.close();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the database was too busy to copy');
}

// One handle per live file, closed only once SQLite has let go of the file:
// closing it sooner would drop SQLite's own locks (see driver.ts).
const g = globalThis as typeof globalThis & { __crmPageFiles?: Map<string, number> };
const handles = () => (g.__crmPageFiles ??= new Map());

function handleOn(path: string): number {
  const open = handles().get(path);
  if (open !== undefined) {
    if (fstatSync(open).ino === statSync(path).ino) return open;
    releasePages(path);
  }
  const fd = openSync(path, 'r');
  handles().set(path, fd);
  return fd;
}

/** Let go of a file whose connections are closed. */
export function releasePages(path: string): void {
  const fd = handles().get(path);
  if (fd === undefined) return;
  handles().delete(path);
  closeSync(fd);
}

/** The open, encrypted database as a plain SQLite file, in pieces. */
export async function* plainPages(
  sqlite: Sqlite.Database,
  recoveryKey: string,
): AsyncGenerator<Buffer> {
  const reader = await holdStill(sqlite);
  try {
    const fd = handleOn(sqlite.name);
    const pages = fstatSync(fd).size / PAGE;
    let decrypt: ReturnType<typeof pageDecryptor> | undefined;
    for (let first = 0; first < pages; first += CHUNK_PAGES) {
      const want = Math.min(CHUNK_PAGES, pages - first) * PAGE;
      const chunk = Buffer.alloc(want);
      let got = 0;
      while (got < want) {
        const { bytesRead } = await readAt(fd, chunk, got, want - got, first * PAGE + got);
        if (bytesRead === 0) throw new Error('the database file ended early');
        got += bytesRead;
      }
      decrypt ??= pageDecryptor(recoveryKey, chunk.subarray(0, SALT));
      const out: Buffer[] = [];
      for (let i = 0; i < want / PAGE; i++) {
        out.push(decrypt(chunk.subarray(i * PAGE, (i + 1) * PAGE), first + i + 1));
      }
      yield Buffer.concat(out);
    }
  } finally {
    reader.close();
  }
}
