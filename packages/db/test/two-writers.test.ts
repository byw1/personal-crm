import { afterAll, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, openSqlite, sql } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'crm-writers-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The web server and the jobs process each have a connection. */
it('a transaction that reads first can still write when another process is writing', () => {
  const file = join(dir, 'crm.sqlite');
  const web = createDb(openSqlite(file));
  const jobs = createDb(openSqlite(file));
  web.run(sql`create table t (n integer)`);
  web.run(sql`insert into t values (1)`);
  jobs.$client.pragma('busy_timeout = 0');

  web.transaction((tx) => {
    const { n } = tx.get<{ n: number }>(sql`select n from t`);
    // Someone else trying to slip a write in between waits its turn instead.
    expect(() => jobs.$client.exec('update t set n = 100')).toThrow(/locked/);
    tx.run(sql`update t set n = ${n + 1}`);
    // Inside another one it's a savepoint, not a second lock.
    web.transaction((inner) => inner.run(sql`update t set n = n + 1`));
  });
  expect(jobs.get<{ n: number }>(sql`select n from t`).n).toBe(3);
  jobs.run(sql`update t set n = 100`);
  web.$client.close();
  jobs.$client.close();
});
