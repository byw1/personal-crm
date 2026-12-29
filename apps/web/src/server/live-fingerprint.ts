import type { Database } from '@crm/db';

type Conn = Database['$client'];

/**
 * Tables whose writes are bookkeeping, not something on screen: signing in,
 * background jobs, push subscriptions, settings and migrations. A write to
 * one of these never makes open tabs refresh.
 */
const IGNORED = new Set([
  'sessions',
  'auth_challenges',
  'jobs',
  'push_subscriptions',
  'notifications',
  'app_settings',
  'users',
  'passkeys',
  'known_devices',
  'recovery_codes',
  'security_events',
  // Follows the records it indexes, which count already.
  'search_index',
  // The bytes behind `files`, which is watched.
  'file_data',
  '__drizzle_migrations',
]);

/** Content tables: every real table except bookkeeping, SQLite's own and full-text shadows. */
export function contentTables(conn: Conn): { name: string; updated: boolean }[] {
  const rows = conn
    .prepare(
      `select name, sql from sqlite_master
       where type = 'table' and name not like 'sqlite_%' order by name`,
    )
    .all() as { name: string; sql: string | null }[];
  const virtual = rows
    .filter((r) => /create\s+virtual\s+table/i.test(r.sql ?? ''))
    .map((r) => r.name);
  const isShadow = (name: string) => virtual.some((v) => name.startsWith(`${v}_`));
  return rows
    .filter((r) => !IGNORED.has(r.name) && !virtual.includes(r.name) && !isShadow(r.name))
    .map((r) => ({
      name: r.name,
      updated: (
        conn.prepare(`select name from pragma_table_info(?)`).all(r.name) as {
          name: string;
        }[]
      ).some((c) => c.name === 'updated_at'),
    }));
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * A short string that changes whenever content is added, edited or removed:
 * per table, its row count and newest rowid, plus its newest `updated_at`.
 */
export function contentFingerprint(conn: Conn): string {
  const parts: string[] = [];
  for (const t of contentTables(conn)) {
    const cols = t.updated ? 'count(*), max(rowid), max(updated_at)' : 'count(*), max(rowid)';
    try {
      const row = conn
        .prepare(`select ${cols} from ${q(t.name)}`)
        .raw()
        .get() as unknown[];
      parts.push(`${t.name}:${row.join(',')}`);
    } catch {
      // WITHOUT ROWID tables have no rowid.
      const row = conn
        .prepare(`select count(*)${t.updated ? ', max(updated_at)' : ''} from ${q(t.name)}`)
        .raw()
        .get() as unknown[];
      parts.push(`${t.name}:${row.join(',')}`);
    }
  }
  return parts.join('|');
}
