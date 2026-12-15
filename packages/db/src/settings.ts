import type { Database } from './client.js';

/**
 * Small typed reads and writes of `app_settings` (key → JSON), for settings
 * that live in the app instead of environment variables. Raw SQL on purpose:
 * it works on any connection, including one opened before Drizzle.
 */
export function getSetting<T>(db: Database, key: string): T | undefined {
  const row = db.$client.prepare('select value from app_settings where key = ?').get(key) as
    { value: string | null } | undefined;
  if (!row || row.value === null) return undefined;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return undefined;
  }
}

/** Write a setting; `undefined` deletes it. */
export function setSetting(db: Database, key: string, value: unknown): void {
  if (value === undefined) {
    db.$client.prepare('delete from app_settings where key = ?').run(key);
    return;
  }
  db.$client
    .prepare(
      `insert into app_settings (key, value, updated_at) values (?, ?, ?)
       on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(key, JSON.stringify(value), Date.now());
}
