import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import Sqlite from 'better-sqlite3';
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { upgradeDatabase, UpgradeError } from '../src/upgrade';

/** Runs against real SQLite files in a temp folder. No server needed. */
const here = dirname(fileURLToPath(import.meta.url));
const shipped = join(here, '..', 'migrations');

interface Journal {
  entries: { idx: number; when: number; tag: string; breakpoints: boolean; version: string }[];
}

const cleanup: string[] = [];
afterAll(() => cleanup.forEach((d) => rmSync(d, { recursive: true, force: true })));

const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(d);
  return d;
};

/** A copy of the migrations, cut to the first `count` (an older release), plus extras. */
function migrationsFolder(count?: number, extra: { tag: string; sql: string }[] = []) {
  const dir = tmp('crm-migrations-');
  cpSync(shipped, dir, { recursive: true });
  const journalPath = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal;
  if (count !== undefined) journal.entries = journal.entries.slice(0, count);
  let when = journal.entries.at(-1)!.when;
  for (const e of extra) {
    when += 1000;
    journal.entries.push({
      idx: journal.entries.length,
      when,
      tag: e.tag,
      breakpoints: true,
      version: '6',
    });
    writeFileSync(join(dir, `${e.tag}.sql`), e.sql);
  }
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

let file: string;
function query<T>(text: string, ...params: unknown[]): T[] {
  const db = new Sqlite(file);
  try {
    return db.prepare(text).all(...params) as T[];
  } finally {
    db.close();
  }
}
function exec(text: string) {
  const db = new Sqlite(file);
  try {
    db.exec(text);
  } finally {
    db.close();
  }
}

const quiet = { log: () => {} };
const total = (JSON.parse(readFileSync(join(shipped, 'meta', '_journal.json'), 'utf8')) as Journal)
  .entries.length;

describe('upgradeDatabase (SQLite)', () => {
  beforeEach(() => {
    file = join(tmp('crm-db-'), 'nested', 'crm.sqlite');
  });

  const later = [
    { tag: '9001_people', sql: 'create table later_people (id text primary key, name text);' },
    { tag: '9002_nickname', sql: 'alter table later_people add column nickname text;' },
    { tag: '9003_user_tz', sql: "alter table users add column time_zone text default 'UTC';" },
  ];

  it('installs a fresh database (creating its folder), then has nothing to do', async () => {
    const first = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: shipped,
      ...quiet,
    });
    expect(first).toMatchObject({ status: 'upgraded', fromMigrations: 0, toMigrations: total });
    const again = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: shipped,
      ...quiet,
    });
    expect(again.status).toBe('up-to-date');
    expect(query<{ journal_mode: string }>('pragma journal_mode')[0]?.journal_mode).toBe('wal');
  });

  it('seeds the default circles', async () => {
    await upgradeDatabase({ databasePath: file, migrationsFolder: shipped, ...quiet });
    const names = query<{ name: string }>('select name from circles order by sort').map(
      (r) => r.name,
    );
    expect(names).toEqual(['Inner circle', 'Close', 'Network', 'Acquaintances']);
  });

  it('jumps several versions at once, keeping the data', async () => {
    await upgradeDatabase({ databasePath: file, migrationsFolder: shipped, ...quiet });
    exec(`insert into users (id, email, name, password_hash, role)
          values ('usr_old', 'old@example.com', 'Old Timer', 'x', 'owner')`);

    const result = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: migrationsFolder(undefined, later),
      ...quiet,
    });
    expect(result).toMatchObject({
      status: 'upgraded',
      fromMigrations: total,
      toMigrations: total + later.length,
    });
    expect(query(`select email, time_zone from users where id = 'usr_old'`)).toEqual([
      { email: 'old@example.com', time_zone: 'UTC' },
    ]);
  });

  it('rolls a failed upgrade all the way back', async () => {
    await upgradeDatabase({ databasePath: file, migrationsFolder: shipped, ...quiet });
    const broken = migrationsFolder(undefined, [
      { tag: '9998_fine', sql: 'create table upgrade_probe (id int);' },
      { tag: '9999_broken', sql: 'alter table no_such_table add column x int;' },
    ]);

    await expect(
      upgradeDatabase({ databasePath: file, migrationsFolder: broken, ...quiet }),
    ).rejects.toBeInstanceOf(UpgradeError);

    // Not even the good migration before the broken one stuck.
    expect(query<{ n: number }>('select count(*) as n from __drizzle_migrations')[0]?.n).toBe(
      total,
    );
    expect(query(`select 1 from sqlite_master where name = 'upgrade_probe'`)).toHaveLength(0);
    const [last] = query<{ ok: number; error: string }>(
      'select ok, error from __crm_upgrades order by id desc limit 1',
    );
    expect(last?.ok).toBe(0);
    expect(last?.error).toMatch(/no_such_table/);
  });

  it('refuses a migration that would leave dangling references', async () => {
    await upgradeDatabase({ databasePath: file, migrationsFolder: shipped, ...quiet });
    const dangling = migrationsFolder(undefined, [
      {
        tag: '9999_dangling',
        sql: "insert into sessions (id, user_id, expires_at) values ('s', 'usr_missing', 0);",
      },
    ]);
    await expect(
      upgradeDatabase({ databasePath: file, migrationsFolder: dangling, ...quiet }),
    ).rejects.toThrow(/missing rows/);
    expect(query('select * from sessions')).toHaveLength(0);
  });

  it('refuses to run an older build against a newer database', async () => {
    await upgradeDatabase({
      databasePath: file,
      migrationsFolder: migrationsFolder(undefined, later.slice(0, 1)),
      ...quiet,
    });
    const result = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: shipped,
      ...quiet,
    });
    expect(result.status).toBe('database-newer');
    const forced = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: shipped,
      allowDowngrade: true,
      ...quiet,
    });
    expect(forced.status).toBe('up-to-date');
  });

  it('lets several processes starting together take turns', async () => {
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        upgradeDatabase({ databasePath: file, migrationsFolder: shipped, ...quiet }),
      ),
    );
    expect(results.filter((r) => r.status === 'upgraded').length).toBeGreaterThanOrEqual(1);
    expect(query<{ n: number }>('select count(*) as n from __drizzle_migrations')[0]?.n).toBe(
      total,
    );
  });

  it('backs up before upgrading an existing database, and the backup opens', async () => {
    await upgradeDatabase({ databasePath: file, migrationsFolder: migrationsFolder(1), ...quiet });
    exec(`insert into users (id, email, password_hash) values ('usr_1', 'a@example.com', 'x')`);
    const backupDir = tmp('crm-backups-');
    const result = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: shipped,
      backupDir,
      ...quiet,
    });
    expect(result.status).toBe('upgraded');
    const files = readdirSync(backupDir).filter((f) => f.endsWith('.sqlite'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^personal-crm-.*-to-/);
    const copy = new Sqlite(join(backupDir, files[0]!), { readonly: true });
    expect(copy.prepare('select email from users').all()).toEqual([{ email: 'a@example.com' }]);
    // The backup is from before: no people table yet.
    expect(copy.prepare(`select 1 from sqlite_master where name = 'people'`).all()).toHaveLength(0);
    copy.close();
  });
});
