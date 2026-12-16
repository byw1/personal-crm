import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, openSqlite, openSqliteReadonly, upgradeOpen, type Database } from '@crm/db';
import * as m from '../src/server/model/mutations';
import { contentFingerprint, contentTables } from '../src/server/live-fingerprint';

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);

let dir: string;
let db: Database;
let watcher: Database['$client'];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'crm-live-'));
  const file = join(dir, 'crm.sqlite');
  const sqlite = openSqlite(file);
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
  watcher = openSqliteReadonly(file);
});

afterEach(() => {
  watcher.close();
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

const dataVersion = () => watcher.pragma('data_version', { simple: true }) as number;

describe('live sync change check', () => {
  it('watches content tables and skips bookkeeping and search shadows', () => {
    const names = contentTables(watcher).map((t) => t.name);
    expect(names).toContain('people');
    expect(names).toContain('touches');
    expect(names).toContain('reminders');
    expect(names).not.toContain('sessions');
    expect(names).not.toContain('jobs');
    expect(names).not.toContain('app_settings');
    expect(names.some((n) => n.startsWith('sqlite_'))).toBe(false);
  });

  it('sees another connection’s writes: adds, edits and deletes', () => {
    const v0 = dataVersion();
    const f0 = contentFingerprint(watcher);

    const id = m.createPerson(db, { firstName: 'Ada', lastName: 'Live' });
    expect(dataVersion()).not.toBe(v0);
    const f1 = contentFingerprint(watcher);
    expect(f1).not.toBe(f0);

    const touch = m.logTouch(db, { personIds: [id], kind: 'call' });
    const f2 = contentFingerprint(watcher);
    expect(f2).not.toBe(f1);

    m.deleteTouch(db, touch);
    expect(contentFingerprint(watcher)).not.toBe(f2);
  });

  it('ignores bookkeeping writes', () => {
    const before = contentFingerprint(watcher);
    db.$client.prepare(`insert into app_settings (key, value) values ('live.test', '"x"')`).run();
    expect(contentFingerprint(watcher)).toBe(before);
  });
});
