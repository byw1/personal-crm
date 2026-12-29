import 'server-only';
import { statSync } from 'node:fs';
import { databasePath, onCloseDb, openSqliteReadonly, type Database } from '@crm/db';
import { contentFingerprint } from './live-fingerprint';

/**
 * Live sync. Every open tab keeps one Server-Sent Events stream
 * (`/api/live`); when the data changes, from this browser, another device,
 * the Mac app or a background job, each tab hears "change" and refreshes the
 * screen it's on.
 *
 * How a change is spotted without touching every write path: a separate,
 * read-only connection asks SQLite for `PRAGMA data_version` once a second,
 * which moves whenever any other connection commits. Most commits are
 * bookkeeping (sessions, jobs), so a move only counts when the content
 * fingerprint (row counts and newest timestamps of the content tables)
 * changes too. The watcher runs only while at least one tab is listening.
 */

type Listener = (version: number) => void;

interface Watcher {
  listeners: Set<Listener>;
  timer?: ReturnType<typeof setInterval>;
  conn?: Database['$client'];
  ino?: number;
  dataVersion?: number;
  fingerprint?: string;
  version: number;
}

const POLL_MS = 1000;
const g = globalThis as typeof globalThis & { __crmLive?: Watcher };
const w: Watcher = (g.__crmLive ??= { listeners: new Set(), version: 0 });

function close() {
  try {
    w.conn?.close();
  } catch {
    // already closed
  }
  w.conn = undefined;
  w.dataVersion = undefined;
}

// Encrypting the database or restoring a backup replaces the file, and needs
// every connection to let go of it first. The next poll opens the new one.
onCloseDb(close);

function open(path: string): boolean {
  try {
    w.conn = openSqliteReadonly(path);
    w.ino = statSync(path).ino;
    return true;
  } catch {
    w.conn = undefined;
    return false;
  }
}

/** One poll. Exported for tests. */
export function tick(path = databasePath()): void {
  if (path === ':memory:') return;
  // A restore swaps the file underneath us: follow it.
  try {
    if (w.conn && statSync(path).ino !== w.ino) close();
  } catch {
    close();
    return;
  }
  if (!w.conn && !open(path)) return;
  try {
    const dv = w.conn!.pragma('data_version', { simple: true }) as number;
    if (dv === w.dataVersion) return;
    w.dataVersion = dv;
    const fp = contentFingerprint(w.conn!);
    if (w.fingerprint !== undefined && fp !== w.fingerprint) {
      w.version++;
      for (const fn of w.listeners) fn(w.version);
    }
    w.fingerprint = fp;
  } catch {
    close();
  }
}

/** Hear about content changes. Returns the unsubscribe function. */
export function subscribe(fn: Listener): () => void {
  w.listeners.add(fn);
  if (!w.timer) {
    tick();
    w.timer = setInterval(() => tick(), POLL_MS);
    w.timer.unref?.();
  }
  return () => {
    w.listeners.delete(fn);
    if (w.listeners.size === 0 && w.timer) {
      clearInterval(w.timer);
      w.timer = undefined;
      close();
    }
  };
}

/** How many tabs are listening (for tests and the health page). */
export const listenerCount = () => w.listeners.size;
