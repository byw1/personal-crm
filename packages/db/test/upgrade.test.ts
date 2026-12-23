import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import Sqlite from 'better-sqlite3';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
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
function migrationsFolder(
  count?: number,
  extra: { tag: string; sql: string; down?: string }[] = [],
) {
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
    if (e.down) writeFileSync(join(dir, 'down', `${e.tag}.sql`), e.down);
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

/** The first migration that must be undoable: everything before shipped with the first release. */
const FIRST_UNDOABLE = 10;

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
    // These changes ship no undo, so choosing the older version isn't enough.
    const chosen = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: shipped,
      allowDowngrade: true,
      ...quiet,
    });
    expect(chosen.status).toBe('database-newer');
    const forced = await upgradeDatabase({
      databasePath: file,
      migrationsFolder: shipped,
      allowDowngrade: 'force',
      ...quiet,
    });
    expect(forced.status).toBe('up-to-date');
  });

  describe('going back to an older version', () => {
    const undoable = [
      {
        tag: '9001_gifts',
        sql: `create table gifts (id text primary key, person_id text references people(id));`,
        down: '-- loses: Gift history.\ndrop table gifts;',
      },
      {
        tag: '9002_pronouns',
        sql: `alter table people add column pronouns text;`,
        down: '-- loses: Pronouns.\nalter table people drop column pronouns;',
      },
    ];
    const older = { migrationsFolder: shipped, allowDowngrade: true, ...quiet } as const;
    const schemaOf = () =>
      query(`select type, name, tbl_name, sql from sqlite_master where name not like 'sqlite_%'
             order by type, name`);

    it('undoes the newer changes, keeps the data, and can come forward again', async () => {
      await upgradeDatabase({ databasePath: file, migrationsFolder: shipped, ...quiet });
      const before = schemaOf();
      const newer = migrationsFolder(undefined, undoable);
      await upgradeDatabase({ databasePath: file, migrationsFolder: newer, ...quiet });
      exec(`insert into people (id, first_name, pronouns) values ('p1', 'Sarah', 'she/her');
            insert into gifts values ('g1', 'p1');`);

      // Not by accident: starting the older one changes nothing.
      const refused = await upgradeDatabase({
        databasePath: file,
        migrationsFolder: shipped,
        ...quiet,
      });
      expect(refused).toMatchObject({ status: 'database-newer' });
      expect(refused.status === 'database-newer' && refused.message).toMatch(
        /removes: Pronouns. Gift history. A backup is kept/,
      );
      expect(query('select * from gifts')).toHaveLength(1);

      const backupDir = tmp('crm-backups-');
      const back = await upgradeDatabase({ databasePath: file, backupDir, ...older });
      expect(back).toMatchObject({
        status: 'downgraded',
        toMigrations: total,
        loses: ['Pronouns.', 'Gift history.'],
      });
      expect(schemaOf()).toEqual(before);
      expect(query('select first_name from people')).toEqual([{ first_name: 'Sarah' }]);

      // What went is in the backup.
      const copy = new Sqlite(join(backupDir, readdirSync(backupDir)[0]!), { readonly: true });
      expect(copy.prepare('select pronouns from people').all()).toEqual([{ pronouns: 'she/her' }]);
      copy.close();

      expect((await upgradeDatabase({ databasePath: file, ...older })).status).toBe('up-to-date');
      const again = await upgradeDatabase({
        databasePath: file,
        migrationsFolder: newer,
        ...quiet,
      });
      expect(again.status).toBe('upgraded');
      expect(query('select first_name, pronouns from people')).toEqual([
        { first_name: 'Sarah', pronouns: null },
      ]);
    });

    it('changes nothing when an undo fails half way', async () => {
      const newer = migrationsFolder(undefined, [
        { ...undoable[0]!, down: '-- loses: nothing\ndrop table no_such_table;' },
        undoable[1]!,
      ]);
      await upgradeDatabase({ databasePath: file, migrationsFolder: newer, ...quiet });
      const before = schemaOf();
      await expect(upgradeDatabase({ databasePath: file, ...older })).rejects.toThrow(
        /rolled back.*no_such_table/,
      );
      expect(schemaOf()).toEqual(before);
    });

    it('refuses to cross a change marked irreversible, and says why', async () => {
      const newer = migrationsFolder(undefined, [
        { ...undoable[0]!, down: '-- irreversible: Notes were merged into one table.' },
      ]);
      await upgradeDatabase({ databasePath: file, migrationsFolder: newer, ...quiet });
      const result = await upgradeDatabase({ databasePath: file, ...older });
      expect(result.status === 'database-newer' && result.message).toMatch(/Notes were merged/);
    });

    it('never runs an undo that reaches outside the database', async () => {
      const newer = migrationsFolder(undefined, [undoable[0]!]);
      await upgradeDatabase({ databasePath: file, migrationsFolder: newer, ...quiet });
      exec(
        `update __crm_undo set sql = 'attach database ''/tmp/x'' as x' where tag = '9001_gifts'`,
      );
      expect((await upgradeDatabase({ databasePath: file, ...older })).status).toBe(
        'database-newer',
      );
    });

    // The guard for every future migration: it ships an undo, and the undo
    // leaves exactly the schema the version before it had.
    const tags = (
      JSON.parse(readFileSync(join(shipped, 'meta', '_journal.json'), 'utf8')) as Journal
    ).entries.map((e) => e.tag);
    it.each(tags.slice(FIRST_UNDOABLE).map((tag, i) => [tag, FIRST_UNDOABLE + i] as const))(
      '%s can be undone (or says why not)',
      async (tag, index) => {
        const down = join(shipped, 'down', `${tag}.sql`);
        expect(existsSync(down), `add packages/db/migrations/down/${tag}.sql`).toBe(true);
        const previous = migrationsFolder(index);
        await upgradeDatabase({ databasePath: file, migrationsFolder: previous, ...quiet });
        const before = schemaOf();
        await upgradeDatabase({
          databasePath: file,
          migrationsFolder: migrationsFolder(index + 1),
          ...quiet,
        });
        const back = await upgradeDatabase({
          databasePath: file,
          ...older,
          migrationsFolder: previous,
        });
        if (/^--\s*irreversible:/im.test(readFileSync(down, 'utf8'))) {
          expect(back.status).toBe('database-newer');
        } else {
          expect(back.status).toBe('downgraded');
          expect(schemaOf()).toEqual(before);
        }
      },
    );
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
