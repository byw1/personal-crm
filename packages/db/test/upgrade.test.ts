import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import pg from 'pg';
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { upgradeDatabase, findPgDump, UpgradeError } from '../src/upgrade';

/**
 * Runs against a real Postgres. Set TEST_DATABASE_URL to a database this test
 * may drop and recreate (CI's upgrade job does); skipped otherwise.
 */
const url = process.env.TEST_DATABASE_URL;
const here = dirname(fileURLToPath(import.meta.url));
const shipped = join(here, '..', 'migrations');

interface Journal {
  entries: { idx: number; when: number; tag: string; breakpoints: boolean; version: string }[];
}

/** A copy of the migrations, cut to the first `count` (an older release), plus extras. */
function migrationsFolder(count?: number, extra: { tag: string; sql: string }[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'crm-migrations-'));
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
      version: '7',
    });
    writeFileSync(join(dir, `${e.tag}.sql`), e.sql);
  }
  writeFileSync(journalPath, JSON.stringify(journal));
  cleanup.push(dir);
  return dir;
}

const cleanup: string[] = [];
afterAll(() => cleanup.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function query<T extends pg.QueryResultRow>(text: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(text, params)).rows;
  } finally {
    await c.end();
  }
}

const quiet = { log: () => {} };
const total = (JSON.parse(readFileSync(join(shipped, 'meta', '_journal.json'), 'utf8')) as Journal)
  .entries.length;

describe.skipIf(!url)('upgradeDatabase (real Postgres)', () => {
  beforeEach(async () => {
    await query(
      'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;',
    );
  });

  // Releases after this one, for the "skipped versions" cases.
  const later = [
    { tag: '9001_people', sql: 'create table later_people (id text primary key, name text);' },
    { tag: '9002_nickname', sql: 'alter table later_people add column nickname text;' },
    { tag: '9003_user_tz', sql: "alter table users add column time_zone text default 'UTC';" },
  ];

  it('installs a fresh database, then has nothing to do', async () => {
    const first = await upgradeDatabase({
      connectionString: url!,
      migrationsFolder: shipped,
      ...quiet,
    });
    expect(first).toMatchObject({ status: 'upgraded', fromMigrations: 0, toMigrations: total });
    const again = await upgradeDatabase({
      connectionString: url!,
      migrationsFolder: shipped,
      ...quiet,
    });
    expect(again.status).toBe('up-to-date');
  });

  it('jumps several versions at once, keeping the data', async () => {
    // An install on this release, with an owner in it, that skips three releases.
    await upgradeDatabase({ connectionString: url!, migrationsFolder: shipped, ...quiet });
    await query(
      `insert into users (id, email, name, password_hash, role)
       values ('usr_old', 'old@example.com', 'Old Timer', 'x', 'owner')`,
    );

    const result = await upgradeDatabase({
      connectionString: url!,
      migrationsFolder: migrationsFolder(undefined, later),
      ...quiet,
    });
    expect(result).toMatchObject({
      status: 'upgraded',
      fromMigrations: total,
      toMigrations: total + later.length,
    });
    const [row] = await query<{ email: string; time_zone: string }>(
      `select email, time_zone from users where id = 'usr_old'`,
    );
    expect(row).toEqual({ email: 'old@example.com', time_zone: 'UTC' });
  });

  it('rolls a failed upgrade all the way back', async () => {
    await upgradeDatabase({ connectionString: url!, migrationsFolder: shipped, ...quiet });
    const broken = migrationsFolder(undefined, [
      { tag: '9998_fine', sql: 'create table upgrade_probe (id int);' },
      { tag: '9999_broken', sql: 'alter table no_such_table add column x int;' },
    ]);

    await expect(
      upgradeDatabase({ connectionString: url!, migrationsFolder: broken, ...quiet }),
    ).rejects.toBeInstanceOf(UpgradeError);

    // Not even the good migration before the broken one stuck.
    const [{ n }] = (await query<{ n: number }>(
      'select count(*)::int as n from drizzle.__drizzle_migrations',
    )) as [{ n: number }];
    expect(n).toBe(total);
    const probe = await query(
      `select 1 from information_schema.tables where table_name = 'upgrade_probe'`,
    );
    expect(probe).toHaveLength(0);
    const [last] = await query<{ ok: boolean; error: string }>(
      'select ok, error from drizzle.crm_upgrades order by id desc limit 1',
    );
    expect(last?.ok).toBe(false);
    expect(last?.error).toMatch(/no_such_table/);
  });

  it('refuses to run an older build against a newer database', async () => {
    await upgradeDatabase({
      connectionString: url!,
      migrationsFolder: migrationsFolder(undefined, later.slice(0, 1)),
      ...quiet,
    });
    const result = await upgradeDatabase({
      connectionString: url!,
      migrationsFolder: shipped,
      ...quiet,
    });
    expect(result.status).toBe('database-newer');
    const forced = await upgradeDatabase({
      connectionString: url!,
      migrationsFolder: shipped,
      allowDowngrade: true,
      ...quiet,
    });
    expect(forced.status).toBe('up-to-date');
  });

  it('lets two servers booting together take turns', async () => {
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        upgradeDatabase({ connectionString: url!, migrationsFolder: shipped, ...quiet }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual(['up-to-date', 'up-to-date', 'upgraded']);
  });

  it.skipIf(!findPgDump())('backs up before upgrading an existing database', async () => {
    await upgradeDatabase({ connectionString: url!, migrationsFolder: shipped, ...quiet });
    const backupDir = mkdtempSync(join(tmpdir(), 'crm-backups-'));
    cleanup.push(backupDir);
    const result = await upgradeDatabase({
      connectionString: url!,
      migrationsFolder: migrationsFolder(undefined, later.slice(0, 1)),
      backupDir,
      ...quiet,
    });
    expect(result.status).toBe('upgraded');
    const dumps = readdirSync(backupDir).filter((f) => f.endsWith('.dump'));
    expect(dumps).toHaveLength(1);
    expect(dumps[0]).toMatch(/^personal-crm-/);
  });
});
