import Sqlite from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { createDb, nativeBinding, openSqlite, type Database } from './client.js';
import { migrationsFolder } from './backups.js';
import { upgradeOpen } from './upgrade.js';

/**
 * The public demo (`CRM_DEMO=1`, started by apps/web/demo/server.mjs).
 *
 * Each visitor gets a database of their own, in memory, filled with sample
 * people. Nobody sees anyone else's changes, nothing reaches the disk, and it
 * is thrown away after a while. This file is the bookkeeping; the server wraps
 * each request in `runWithDb(sandbox.db, …)`.
 */

/** Which sandbox a browser has. */
export const DEMO_COOKIE = 'crm_demo';
/** Set by the demo server for the start route; stripped from what visitors send. */
export const DEMO_HEADER = 'x-crm-demo-sandbox';

const MINUTE = 60_000;

export interface DemoSandbox {
  id: string;
  db: Database;
  createdAt: number;
  usedAt: number;
}

export class DemoBusyError extends Error {
  constructor() {
    super('The demo is full right now. Try again in a few minutes.');
    this.name = 'DemoBusyError';
  }
}

/** An empty, up-to-date database as bytes, to stamp out sandboxes from. */
export async function demoTemplate(): Promise<Buffer> {
  const sqlite = openSqlite(':memory:');
  try {
    await upgradeOpen(sqlite, {
      migrationsFolder: migrationsFolder(),
      backupDir: null,
      log: () => {},
    });
    return sqlite.serialize();
  } finally {
    sqlite.close();
  }
}

export class DemoSandboxes {
  private readonly all = new Map<string, DemoSandbox>();
  readonly max: number;
  readonly idleMs: number;
  readonly lifeMs: number;
  /** One visitor can't fill the memory: a write past this fails. */
  readonly maxBytes: number;
  private readonly now: () => number;

  constructor(
    private readonly template: Buffer,
    opts: {
      max?: number;
      idleMs?: number;
      lifeMs?: number;
      maxBytes?: number;
      now?: () => number;
    } = {},
  ) {
    this.max = opts.max ?? 100;
    this.idleMs = opts.idleMs ?? 60 * MINUTE;
    this.lifeMs = opts.lifeMs ?? 4 * 60 * MINUTE;
    this.maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.all.size;
  }

  create(): DemoSandbox {
    this.sweep();
    if (this.all.size >= this.max) this.makeRoom();
    const sqlite = new Sqlite(this.template, { nativeBinding: nativeBinding() });
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('cache_size = -256');
    const page = sqlite.pragma('page_size', { simple: true }) as number;
    sqlite.pragma(`max_page_count = ${Math.floor(this.maxBytes / page)}`);
    const at = this.now();
    const box = {
      id: randomBytes(32).toString('base64url'),
      db: createDb(sqlite),
      createdAt: at,
      usedAt: at,
    };
    this.all.set(box.id, box);
    return box;
  }

  /** The visitor's sandbox, or null when there's none or its time is up. */
  use(id: string | undefined): DemoSandbox | null {
    const box = id ? this.all.get(id) : undefined;
    if (!box) return null;
    if (this.expired(box)) {
      this.drop(box.id);
      return null;
    }
    box.usedAt = this.now();
    return box;
  }

  drop(id: string): void {
    const box = this.all.get(id);
    if (!box) return;
    this.all.delete(id);
    box.db.$client.close();
  }

  sweep(): void {
    for (const box of [...this.all.values()]) if (this.expired(box)) this.drop(box.id);
  }

  private expired(box: DemoSandbox): boolean {
    const now = this.now();
    return now - box.usedAt > this.idleMs || now - box.createdAt > this.lifeMs;
  }

  /** Full: end the one left alone longest, but never one in use just now. */
  private makeRoom(): void {
    const oldest = [...this.all.values()].sort((a, b) => a.usedAt - b.usedAt)[0];
    if (!oldest || this.now() - oldest.usedAt < 5 * MINUTE) throw new DemoBusyError();
    this.drop(oldest.id);
  }
}

// ─── What a visitor may open ─────────────────────────────────────────────────

/**
 * - `public`: no sandbox needed (static files, the front page, health).
 * - `start`: makes a sandbox.
 * - `off`: a page about this server, or one that needs an outside account.
 *   Visitors get a short note instead.
 * - `front`: signing in and first-run setup mean nothing here; back to the start.
 * - `gone`: not served at all.
 * - `app`: everything else, inside the visitor's sandbox.
 */
export type DemoRoute = 'public' | 'start' | 'off' | 'front' | 'gone' | 'app';

const PUBLIC =
  /^\/(demo|favicon\.svg|manifest\.webmanifest|offline\.html|api\/health|icons\/[^/]+|_next\/static\/.+)$/;

/** Settings that touch the machine, the network or a real account. */
const OFF =
  /^\/settings\/(ai|backups|comms|email|integrations|iphone|notifications|photos|sign-in|status|texts|updates)([/.]|$)|^\/passkey-setup([/.]|$)/;

/** API routes the app's own pages call from the browser. The rest are for other programs. */
const API_OK = /^\/api\/export$/;

export function demoRoute(path: string): DemoRoute {
  if (path === '/demo/start') return 'start';
  if (PUBLIC.test(path)) return 'public';
  if (OFF.test(path)) return 'off';
  if (/^\/(login|setup)([/.]|$)/.test(path)) return 'front';
  // No service worker: it would keep saved pages after the demo has ended.
  if (path === '/sw.js') return 'gone';
  if (/^\/api(\/|$)/.test(path)) return API_OK.test(path) ? 'app' : 'gone';
  return 'app';
}
