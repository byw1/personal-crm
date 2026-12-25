import 'server-only';
import { randomBytes } from 'node:crypto';

/**
 * Short-lived undo tokens. An action that deletes or changes something
 * registers how to put it back and hands the token to the page, which shows
 * an "Undo" toast. Tokens live in this server process for ten minutes; the
 * app runs as one process on one machine, so that's all undo needs.
 */

type Undo = { run: () => void | Promise<void>; expires: number; paths: string[] };

const TTL_MS = 10 * 60_000;
const g = globalThis as unknown as { __crmUndo?: Map<string, Undo> };
const store = (g.__crmUndo ??= new Map());

export type { UndoResult } from '@/lib/undo';

export function rememberUndo(run: Undo['run'], paths: string[] = []): string {
  const now = Date.now();
  for (const [k, v] of store) if (v.expires < now) store.delete(k);
  const token = randomBytes(12).toString('base64url');
  store.set(token, { run, expires: now + TTL_MS, paths });
  return token;
}

/** Whether this token still works. */
export function canUndo(token: string): boolean {
  const u = store.get(token);
  return !!u && u.expires >= Date.now();
}

/** Runs and forgets the undo; returns the paths to refresh, or null if it expired. */
export async function runUndo(token: string): Promise<string[] | null> {
  const u = store.get(token);
  store.delete(token);
  if (!u || u.expires < Date.now()) return null;
  await u.run();
  return u.paths;
}
