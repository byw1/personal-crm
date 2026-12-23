import type Sqlite from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './paths.js';

/**
 * Going back to an older version without losing the data.
 *
 * An older build can't know how to undo changes made after it was built. So
 * every migration ships with its undo (`migrations/down/<tag>.sql`), and the
 * newer build writes those undos **into the database** as it upgrades it. An
 * older build that opens the database reads them from there, newest first,
 * until the schema is the one it knows.
 *
 * The first comment in an undo file says what it costs:
 *
 *   -- loses: Open loops             shown to the person before they go back
 *   -- loses: nothing                it only undoes structure
 *   -- irreversible: why             can't be undone; needs a major version
 */

export interface UndoStep {
  /** The migration's `when` in the journal, as in `__drizzle_migrations`. */
  createdAt: number;
  tag: string;
  sql: string;
  /** What goes away, in words a person understands. Null: nothing. */
  loses: string | null;
  /** Why it can't be undone, or null when it can. */
  irreversible: string | null;
}

export interface DowngradePlan {
  possible: boolean;
  /** Why not, when it isn't. */
  reason: string | null;
  /** What going back removes, newest change first. */
  loses: string[];
  steps: UndoStep[];
}

const TABLE = '__crm_undo';

/** An undo only changes tables. Anything reaching outside the file is refused. */
const FORBIDDEN = /\b(attach|detach|vacuum|pragma|load_extension|commit|rollback|begin)\b/i;

export function parseUndo(createdAt: number, tag: string, text: string): UndoStep {
  const loses = /^--\s*loses:\s*(.+)$/im.exec(text)?.[1]?.trim() ?? null;
  const irreversible = /^--\s*irreversible:\s*(.+)$/im.exec(text)?.[1]?.trim() ?? null;
  if (!loses && !irreversible) {
    throw new Error(`down/${tag}.sql must start with "-- loses: …" or "-- irreversible: …"`);
  }
  const sql = text.replace(/^\s*--.*$/gm, '').trim();
  if (FORBIDDEN.test(sql)) throw new Error(`down/${tag}.sql may only change tables and rows`);
  return {
    createdAt,
    tag,
    sql,
    loses: loses && !/^nothing\.?$/i.test(loses) ? loses : null,
    irreversible,
  };
}

/** The undos this build ships, oldest first. */
export function shippedUndos(migrationsFolder: string): UndoStep[] {
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { when: number; tag: string }[] };
  const out: UndoStep[] = [];
  for (const e of journal.entries) {
    const file = join(migrationsFolder, 'down', `${e.tag}.sql`);
    if (existsSync(file)) out.push(parseUndo(e.when, e.tag, readFileSync(file, 'utf8')));
  }
  return out;
}

/** Keep this build's undos in the database, for an older build to find. */
export function saveUndos(sqlite: Sqlite.Database, steps: UndoStep[]): void {
  sqlite.exec(`create table if not exists ${TABLE} (
    created_at integer primary key,
    tag text not null,
    sql text not null,
    loses text,
    irreversible text
  )`);
  const put = sqlite.prepare(
    `insert into ${TABLE} (created_at, tag, sql, loses, irreversible) values (?, ?, ?, ?, ?)
     on conflict (created_at) do update set tag = excluded.tag, sql = excluded.sql,
       loses = excluded.loses, irreversible = excluded.irreversible
     where sql <> excluded.sql or loses is not excluded.loses
       or irreversible is not excluded.irreversible`,
  );
  for (const s of steps) put.run(s.createdAt, s.tag, s.sql, s.loses, s.irreversible);
}

/**
 * What it takes to bring this database back to a build whose last migration
 * is `lastShipped`. No steps means it is already there (or older).
 */
export function planDowngrade(sqlite: Sqlite.Database, lastShipped: number): DowngradePlan {
  const has = (t: string) =>
    !!sqlite.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(t);
  const applied = (
    has('__drizzle_migrations')
      ? sqlite
          .prepare(
            `select cast(created_at as integer) as at from __drizzle_migrations
             where cast(created_at as integer) > ? order by 1 desc`,
          )
          .all(lastShipped)
      : []
  ) as { at: number }[];
  const saved = new Map(
    (has(TABLE)
      ? (sqlite
          .prepare(`select created_at as createdAt, tag, sql, loses, irreversible from ${TABLE}`)
          .all() as UndoStep[])
      : []
    ).map((s) => [s.createdAt, s]),
  );
  const steps: UndoStep[] = [];
  const no = (reason: string): DowngradePlan => ({ possible: false, reason, loses: [], steps: [] });
  for (const { at } of applied) {
    const step = saved.get(at);
    if (!step) return no('One of the database changes since then has no way back.');
    if (step.irreversible) return no(step.irreversible);
    if (FORBIDDEN.test(step.sql)) return no(`The undo for ${step.tag} isn't safe to run.`);
    steps.push(step);
  }
  return {
    possible: true,
    reason: null,
    loses: steps.flatMap((s) => (s.loses ? [s.loses] : [])),
    steps,
  };
}

// ─── Consent ──────────────────────────────────────────────────────────────────
//
// An older build never undoes anything just because it was started: that could
// be a stale Docker image, or a second copy sharing the data folder. Someone
// has to have chosen that version. Choosing one (Settings → Updates, the Mac
// app, `crmctl use`) leaves this note, which works once, for that version only.
// crmctl.mjs writes the same file.

const consentFile = (env?: NodeJS.ProcessEnv) =>
  join(dataDir(env), 'update', 'allow-downgrade.json');

export function allowDowngradeTo(version: string, env?: NodeJS.ProcessEnv): void {
  const file = consentFile(env);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ to: version, at: new Date().toISOString() }));
}

export function downgradeAllowedTo(env?: NodeJS.ProcessEnv): string | null {
  try {
    const { to } = JSON.parse(readFileSync(consentFile(env), 'utf8')) as { to?: unknown };
    return typeof to === 'string' ? to : null;
  } catch {
    return null;
  }
}

export function clearDowngradeConsent(env?: NodeJS.ProcessEnv): void {
  rmSync(consentFile(env), { force: true });
}
