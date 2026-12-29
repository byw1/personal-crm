import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Sqlite from 'better-sqlite3';
import { closeDb, getDb, openSqlite, openSqliteReadonly } from '../src/client';
import { backupTo } from '../src/backup';
import {
  backupConfig,
  backupHistory,
  backupsEncrypted,
  backupsUseRecoveryKey,
  inspectBackup,
  listBackups,
  restoreFromBackup,
  runBackup,
  saveBackupConfig,
  setBackupPassphrase,
} from '../src/backups';
import { decryptBackupFile, isEncryptedBackup } from '../src/backup-crypto';
import { checkBackups, isBackupCheckDue, testRestore } from '../src/backup-check';
import { DatabaseInUseError } from '../src/convert';
import {
  databaseKeyHex,
  isEncryptedDatabase,
  newRecoveryKey,
  parseRecoveryKey,
  storedKeys,
} from '../src/database-key';
import { DatabaseLockedError } from '../src/driver';
import {
  clearScratchFiles,
  decryptDatabase,
  encryptDatabase,
  encryptionStatus,
  lockOlderBackups,
} from '../src/encryption';
import { askForKey } from '../src/unlock-page';
import { upgradeDatabase } from '../src/upgrade';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = join(here, '..', 'migrations');

let root: string;
let data: string;
let path: string;
const saved = { ...process.env };

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'crm-enc-'));
  data = join(root, 'data');
  path = join(data, 'crm.sqlite');
  process.env.CRM_DATA_DIR = data;
  process.env.CRM_KEY_DIR = join(root, 'keys');
  delete process.env.CRM_DATABASE_KEY;
  closeDb();
  await upgradeDatabase({ databasePath: path, migrationsFolder: migrations, log: () => {} });
});
afterEach(() => {
  closeDb();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

const add = (name: string, notes = '') =>
  getDb(path)
    .$client.prepare('insert into people (id, first_name, summary) values (?, ?, ?)')
    .run(`per_${name}`, name, notes);
const names = () =>
  (
    getDb(path).$client.prepare('select first_name as n from people order by 1').all() as {
      n: string;
    }[]
  ).map((r) => r.n);
/** Does any file under the data folder hold this text as is? */
const onDisk = (text: string, dir = root): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .filter((f) => readFileSync(f).includes(text));

describe('recovery keys', () => {
  it('survive being written down and typed back', () => {
    const key = newRecoveryKey();
    expect(key).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryKey(` ${key.toLowerCase().replace(/-/g, ' ')} `)).toBe(key);
    expect(parseRecoveryKey('OIL0'.repeat(8))).toBe(Array(8).fill('0110').join('-'));
    expect(parseRecoveryKey(key.slice(1))).toBeNull();
    expect(parseRecoveryKey('U'.repeat(32))).toBeNull();
  });

  it('always give the same database key', () => {
    // If this changes, nobody's encrypted database opens any more.
    expect(databaseKeyHex(Array(8).fill('0123').join('-'))).toMatchInlineSnapshot(
      `"c7044564c3f7750091d25b539814190762e7795e625aa8afe383326e7d903615"`,
    );
  });
});

describe('encrypting the database', () => {
  it('keeps everything, leaves nothing readable, and undoes', async () => {
    add('Ada', 'secret-marker-in-a-note');
    expect(onDisk('secret-marker-in-a-note')).not.toEqual([]);
    const key = newRecoveryKey();
    expect(await encryptDatabase(key)).toEqual({ place: 'file' });

    expect(isEncryptedDatabase(path)).toBe(true);
    expect(encryptionStatus(path)).toEqual({ on: true, place: 'file', ready: true });
    expect(names()).toEqual(['Ada']);
    add('Grace', 'secret-marker-two');
    const hits = getDb(path)
      .$client.prepare(`select count(*) as n from search_fts where search_fts match 'grace'`)
      .get();
    expect(hits).toEqual({ n: 1 });
    expect(onDisk('secret-marker')).toEqual([]);
    expect(statSync(join(root, 'keys', readdirSync(join(root, 'keys'))[0]!)).mode & 0o777).toBe(
      0o600,
    );

    // A fresh start, and live sync's read-only connection.
    closeDb();
    expect(names()).toEqual(['Ada', 'Grace']);
    const ro = openSqliteReadonly(path);
    expect(ro.pragma('data_version', { simple: true })).toBeTypeOf('number');
    ro.close();

    await decryptDatabase();
    expect(isEncryptedDatabase(path)).toBe(false);
    expect(names()).toEqual(['Ada', 'Grace']);
    expect(storedKeys(path)).toEqual([]);
    expect(backupsEncrypted(getDb(path))).toBe(false);
    // Backups made while it was encrypted still restore here.
    const locked = listBackups(join(data, 'backups')).find((b) => b.encrypted)!;
    await restoreFromBackup(locked.file, { databasePath: path, migrationsFolder: migrations });
    expect(names()).toContain('Ada');
  });

  it('is standard SQLCipher 4, so other tools can open it', async () => {
    add('Ada');
    const key = newRecoveryKey();
    await encryptDatabase(key);
    closeDb();
    const db = new Sqlite(path);
    db.pragma(`cipher = 'sqlcipher'`);
    db.pragma('legacy = 4');
    db.pragma(`key = "x'${databaseKeyHex(key)}'"`);
    expect(db.prepare('select first_name from people').pluck().all()).toEqual(['Ada']);
    expect(db.pragma('page_size', { simple: true })).toBe(4096);
    db.close();
  });

  it('refuses while something else has the database open, and changes nothing', async () => {
    add('Ada');
    const other = new Sqlite(path);
    other.prepare('select count(*) from people').get();
    const before = getDb(path).$client.name;
    await expect(encryptDatabase(newRecoveryKey())).rejects.toThrow(DatabaseInUseError);
    other.close();
    expect(isEncryptedDatabase(before)).toBe(false);
    expect(names()).toEqual(['Ada']);
    expect(backupsEncrypted(getDb(path))).toBe(false);
    expect(readdirSync(data).filter((f) => f.includes('converting'))).toEqual([]);
  }, 20_000);

  it('says so when the key is missing or wrong, and leaves the file alone', async () => {
    add('Ada');
    const key = newRecoveryKey();
    await encryptDatabase(key);
    closeDb();
    const bytes = readFileSync(path);
    process.env.CRM_KEY_DIR = join(root, 'another-machine');
    expect(() => getDb(path)).toThrow(DatabaseLockedError);
    process.env.CRM_DATABASE_KEY = newRecoveryKey();
    expect(() => getDb(path)).toThrow(/doesn’t open/);
    expect(readFileSync(path).equals(bytes)).toBe(true);
    // Typed in through the environment, as in Docker.
    process.env.CRM_DATABASE_KEY = key.toLowerCase();
    expect(names()).toEqual(['Ada']);
    expect(encryptionStatus(path).place).toBe('environment');
  });

  it('a second try is refused rather than encrypting twice', async () => {
    await encryptDatabase(newRecoveryKey());
    await expect(encryptDatabase(newRecoveryKey())).rejects.toThrow('already encrypted');
  });
});

describe('backups of an encrypted database', () => {
  it('match the database page for page, and open anywhere with the recovery key', async () => {
    const big = 'x'.repeat(50_000);
    for (let i = 0; i < 60; i++) add(`P${i}`, `${i}${big}`);
    const key = newRecoveryKey();
    await encryptDatabase(key);
    getDb(path).$client.prepare(`delete from people where id = 'per_P3'`).run();
    const run = await runBackup(getDb(path), 'manual');
    expect(run).toMatchObject({ ok: true, people: 59 });
    expect(isEncryptedBackup(run.file!)).toBe(true);

    const plain = join(root, 'plain.sqlite');
    await decryptBackupFile(run.file!, plain, { passphrases: [key] });
    const db = new Sqlite(plain);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(db.pragma('journal_mode', { simple: true })).toBe('delete');
    expect(db.prepare('select id, summary from people order by id').all()).toEqual(
      getDb(path).$client.prepare('select id, summary from people order by id').all(),
    );
    db.close();
    expect(inspectBackup(plain, migrations)).toMatchObject({ ok: true, people: 59 });
  });

  it('are consistent while the app and another process keep writing', async () => {
    for (let i = 0; i < 40; i++) add(`P${i}`, 'x'.repeat(60_000));
    const key = newRecoveryKey();
    await encryptDatabase(key);
    const other = openSqlite(path);
    let writing = true;
    let n = 0;
    const writer = (async () => {
      while (writing) {
        const conn = n % 2 ? other : getDb(path).$client;
        // Two rows that must always agree.
        conn.transaction(() => {
          for (const k of ['a', 'b']) {
            conn
              .prepare(
                `insert into app_settings (key, value, updated_at) values (?, ?, 0)
                 on conflict (key) do update set value = excluded.value`,
              )
              .run(`pair.${k}`, JSON.stringify(n));
          }
          conn
            .prepare(`update people set summary = ? where id = ?`)
            .run(`${n}`.repeat(9000), `per_P${n % 40}`);
        })();
        n++;
        if (n % 10 === 0) conn.pragma('wal_checkpoint(PASSIVE)');
        await new Promise((r) => setTimeout(r, 2));
      }
    })();
    for (let i = 0; i < 5; i++) {
      const run = await runBackup(getDb(path), 'manual');
      expect(run.error).toBeUndefined();
      const plain = join(root, `plain-${i}.sqlite`);
      await decryptBackupFile(run.file!, plain, { passphrases: [key] });
      const db = new Sqlite(plain);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
      const pair = db
        .prepare(`select value from app_settings where key like 'pair.%'`)
        .pluck()
        .all();
      expect(new Set(pair).size).toBeLessThanOrEqual(1);
      db.close();
    }
    writing = false;
    await writer;
    expect(n).toBeGreaterThan(20);
    other.close();
  }, 30_000);

  it('are never plain, even with backup encryption turned off', async () => {
    await encryptDatabase(newRecoveryKey());
    const db = getDb(path);
    setBackupPassphrase(db, 'correct horse battery');
    expect(backupsUseRecoveryKey(db)).toBe(false);
    setBackupPassphrase(db, null);
    expect(backupsUseRecoveryKey(db)).toBe(true);
    const run = await runBackup(db, 'manual');
    expect(isEncryptedBackup(run.file!)).toBe(true);
  });

  it('restore into an encrypted database, which stays encrypted', async () => {
    add('Ada', 'secret-marker');
    const plain = await runBackup(getDb(path), 'manual');
    await encryptDatabase(newRecoveryKey());
    add('Grace');
    const locked = await runBackup(getDb(path), 'manual');
    add('Linus');
    await restoreFromBackup(plain.file!, { databasePath: path, migrationsFolder: migrations });
    expect(names()).toEqual(['Ada']);
    expect(isEncryptedDatabase(path)).toBe(true);
    await restoreFromBackup(locked.file!, { databasePath: path, migrationsFolder: migrations });
    expect(names()).toEqual(['Ada', 'Grace']);
    expect(isEncryptedDatabase(path)).toBe(true);
    expect(onDisk('secret-marker')).toEqual([plain.file]);
  });

  it('restore on another machine with the key typed any old way', async () => {
    add('Ada');
    const key = newRecoveryKey();
    await encryptDatabase(key);
    const run = await runBackup(getDb(path), 'manual');
    const file = join(root, 'carried.sqlite.enc');
    copyFileSync(run.file!, file);
    closeDb();
    const other = join(root, 'other', 'crm.sqlite');
    await upgradeDatabase({ databasePath: other, migrationsFolder: migrations, log: () => {} });
    getDb(other);
    const opts = { databasePath: other, migrationsFolder: migrations };
    await expect(restoreFromBackup(file, opts)).rejects.toThrow(/passphrase/);
    await restoreFromBackup(file, { ...opts, passphrase: key.toLowerCase().replace(/-/g, '') });
    expect(getDb(other).$client.prepare('select first_name from people').pluck().all()).toEqual([
      'Ada',
    ]);
  });

  it('locks older backups and the copy an update left behind', async () => {
    add('Ada', 'secret-marker');
    const db = getDb(path);
    const second = join(root, 'second');
    saveBackupConfig(db, { secondDir: second });
    const old = await runBackup(db, 'nightly');
    const when = new Date('2026-01-02T03:04:05Z');
    utimesSync(old.file!, when, when);
    mkdirSync(join(data, 'update', 'pre-update'), { recursive: true });
    await backupTo(db.$client, join(data, 'update', 'pre-update', 'crm.sqlite'));
    await encryptDatabase(newRecoveryKey());
    expect(onDisk('secret-marker')).toHaveLength(3);
    expect(await lockOlderBackups()).toEqual({ locked: 3, failed: [] });
    expect(onDisk('secret-marker')).toEqual([]);
    expect(statSync(`${old.file}.enc`).mtime).toEqual(when);
    await restoreFromBackup(`${old.file}.enc`, {
      databasePath: path,
      migrationsFolder: migrations,
    });
    expect(names()).toEqual(['Ada']);
  });

  it('the backup before an upgrade is locked too', async () => {
    add('Ada', 'secret-marker');
    await encryptDatabase(newRecoveryKey());
    const db = getDb(path).$client;
    // Pretend the last migration hasn't run, by undoing it.
    const last = readdirSync(join(migrations, 'down')).sort().at(-1)!;
    db.exec(readFileSync(join(migrations, 'down', last), 'utf8'));
    db.exec(
      'delete from __drizzle_migrations where created_at = (select max(created_at) from __drizzle_migrations)',
    );
    closeDb();
    const dir = join(root, 'upgrade-backups');
    const result = await upgradeDatabase({
      databasePath: path,
      migrationsFolder: migrations,
      backupDir: dir,
      log: () => {},
    });
    expect(result).toMatchObject({ status: 'upgraded' });
    expect(readdirSync(dir)).toEqual([expect.stringMatching(/-to-.*\.sqlite\.enc$/)]);
    expect(onDisk('secret-marker')).toEqual([]);
    expect(names()).toEqual(['Ada']);
  });
});

describe('the weekly test restore', () => {
  it('passes for good backups in both folders, encrypted or not', async () => {
    add('Ada');
    const db = getDb(path);
    saveBackupConfig(db, { secondDir: join(root, 'second') });
    const run = await runBackup(db, 'nightly');
    expect(run.second).toEqual({ dir: join(root, 'second'), ok: true });
    expect(backupHistory(db).secondOkAt).toBe(run.at);
    const check = await checkBackups(db, { migrationsFolder: migrations });
    expect(check).toMatchObject({
      ok: true,
      places: [
        { place: 'main', ok: true, people: 1 },
        { place: 'second', ok: true, people: 1 },
      ],
    });
    expect(backupHistory(db).check).toEqual(check);
    await encryptDatabase(newRecoveryKey());
    await runBackup(getDb(path), 'nightly');
    expect((await checkBackups(getDb(path), { migrationsFolder: migrations })).ok).toBe(true);
    expect(readdirSync(data).filter((f) => f.includes('check'))).toEqual([]);
  });

  it('catches a damaged copy, an empty folder and the wrong data', async () => {
    for (let i = 0; i < 20; i++) add(`P${i}`, 'x'.repeat(5000));
    const db = getDb(path);
    const second = join(root, 'second');
    saveBackupConfig(db, { secondDir: second });
    const run = await runBackup(db, 'nightly');
    const copy = listBackups(second)[0]!.file;
    const bytes = readFileSync(copy);
    bytes.fill(7, 40_960, 60_000);
    writeFileSync(copy, bytes);
    let check = await checkBackups(db, { migrationsFolder: migrations });
    expect(check.ok).toBe(false);
    expect(check.places.map((p) => p.ok)).toEqual([true, false]);
    expect(check.places[1]!.error).toMatch(/doesn’t restore/);

    rmSync(copy);
    // Intact, but an empty CRM.
    const empty = join(root, 'empty.sqlite');
    await upgradeDatabase({ databasePath: empty, migrationsFolder: migrations, log: () => {} });
    rmSync(run.file!);
    copyFileSync(empty, run.file!);
    check = await checkBackups(db, { migrationsFolder: migrations });
    expect(check.places[0]!.error).toMatch(/0 people, and there were 20/);
    expect(check.places[1]!.error).toMatch(/no backup/);
  });

  it('tests a big backup through a scratch file, and cleans up', async () => {
    add('Ada');
    const db = getDb(path);
    for (const pass of [null, 'correct horse battery']) {
      setBackupPassphrase(db, pass);
      const run = await runBackup(db, 'manual');
      const scratch = join(data, 'scratch.sqlite');
      const { backupSecrets } = await import('../src/backups');
      expect(
        await testRestore(run.file!, {
          secrets: backupSecrets(db),
          scratch,
          migrationsFolder: migrations,
          inMemoryLimit: 0,
        }),
      ).toEqual({ people: 1 });
      expect(existsSync(scratch)).toBe(false);
    }
  });

  it('runs weekly, and daily after a failure', () => {
    const at = '2026-01-01T00:00:00Z';
    const due = (ok: boolean, now: string) =>
      isBackupCheckDue({ at, ok, places: [] }, new Date(now));
    expect(isBackupCheckDue(null)).toBe(true);
    expect(due(true, '2026-01-07T00:00:00Z')).toBe(false);
    expect(due(true, '2026-01-08T00:00:00Z')).toBe(true);
    expect(due(false, '2026-01-02T00:00:00Z')).toBe(true);
  });

  it('a second folder that is unplugged doesn’t fail the backup', async () => {
    const db = getDb(path);
    writeFileSync(join(root, 'blocker'), '');
    saveBackupConfig(db, { secondDir: join(root, 'blocker', 'x') });
    const run = await runBackup(db, 'nightly');
    expect(run.ok).toBe(true);
    expect(run.second?.ok).toBe(false);
    expect(backupConfig(db).secondDir).toBe(join(root, 'blocker', 'x'));
  });
});

describe('moving to a new machine', () => {
  it('asks for the recovery key on the CRM’s own port, then carries on', async () => {
    add('Ada');
    const key = newRecoveryKey();
    await encryptDatabase(key);
    closeDb();
    process.env.CRM_KEY_DIR = join(root, 'new-machine');
    const port = 34_517;
    const unlocked = askForKey(path, { port, host: '127.0.0.1', log: () => {} });
    const url = `http://127.0.0.1:${port}/`;
    const post = (k: string) =>
      fetch(url, { method: 'POST', body: new URLSearchParams({ key: k }) });
    await new Promise((r) => setTimeout(r, 100));
    expect((await fetch(`${url}api/health`)).status).toBe(503);
    expect(await (await fetch(url)).text()).toContain('Enter your recovery key');
    expect((await post('<b>nope')).status).toBe(400);
    expect((await post(newRecoveryKey())).status).toBe(403);
    expect(storedKeys(path)).toEqual([]);
    expect((await post(key.toLowerCase())).status).toBe(200);
    await unlocked;
    expect(names()).toEqual(['Ada']);
  });

  it('clears working copies a crash left behind', () => {
    const old = `${path}.converting-123`;
    const fresh = `${path}.backup-456-789`;
    writeFileSync(old, 'x');
    writeFileSync(fresh, 'x');
    const past = new Date(Date.now() - 2 * 3600_000);
    utimesSync(old, past, past);
    clearScratchFiles(path);
    expect([existsSync(old), existsSync(fresh), existsSync(path)]).toEqual([false, true, true]);
  });
});

describe('from the command line', () => {
  const dist = join(here, '..', 'dist');
  const run = (script: string, args: string[] = [], opts: { input?: string; env?: object } = {}) =>
    spawnSync(process.execPath, [join(dist, script), ...args], {
      encoding: 'utf8',
      input: opts.input,
      env: { ...process.env, ...opts.env },
    });

  it.skipIf(!existsSync(join(dist, 'encryption-cli.js')))(
    'encrypts, exports, blocks an old release, and stops cleanly without the key',
    () => {
      add('Ada');
      closeDb();
      const out = run('encryption-cli.js', ['encrypt']);
      expect(out.stderr).toBe('');
      const key = /Recovery key: (\S+)/.exec(out.stdout)![1]!;
      expect(JSON.parse(run('encryption-cli.js', ['status']).stdout)).toMatchObject({
        encrypted: true,
        key: 'file',
      });
      expect(run('encryption-cli.js', ['show-key']).stdout.trim()).toBe(key);
      expect(run('migrate.js').status).toBe(0);

      const old = join(root, 'old-release', 'migrations');
      mkdirSync(join(old, 'meta'), { recursive: true });
      copyFileSync(join(migrations, 'meta', '_journal.json'), join(old, 'meta', '_journal.json'));
      expect(JSON.parse(run('can-go-back.js', [old]).stdout)).toMatchObject({
        needed: true,
        possible: false,
      });
      expect(JSON.parse(run('can-go-back.js', [migrations]).stdout)).toMatchObject({
        needed: false,
        possible: true,
      });

      const elsewhere = { CRM_KEY_DIR: join(root, 'elsewhere'), CRM_UNLOCK_PAGE: '0' };
      expect(run('migrate.js', [], { env: elsewhere }).status).toBe(4);
      expect(run('encryption-cli.js', ['unlock'], { env: elsewhere, input: 'x\n' }).status).toBe(1);
      expect(
        run('encryption-cli.js', ['unlock'], { env: elsewhere, input: `${key}\n` }).status,
      ).toBe(0);
      expect(run('migrate.js', [], { env: elsewhere }).status).toBe(0);

      const plain = join(root, 'export.sqlite');
      expect(run('encryption-cli.js', ['export', plain]).status).toBe(0);
      const db = new Sqlite(plain);
      expect(db.prepare('select first_name from people').pluck().all()).toEqual(['Ada']);
      db.close();
      expect(run('encryption-cli.js', ['decrypt']).status).toBe(0);
      expect(isEncryptedDatabase(path)).toBe(false);
    },
    30_000,
  );
});
