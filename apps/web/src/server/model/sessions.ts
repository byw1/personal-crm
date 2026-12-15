import { and, desc, eq, gt, ne, sessions, type Database } from '@crm/db';

/**
 * How long a sign-in lasts. A remembered device stays signed in for 90 days
 * after its last visit (the expiry slides forward with use), so a phone used
 * every week or so never asks again. A sign-in with "remember" unticked lasts
 * until the browser closes, and at most a day.
 */
export const REMEMBER_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
export const REMEMBER_MS = REMEMBER_DAYS * DAY_MS;
export const SHORT_SESSION_MS = DAY_MS;
/** Only write `last_seen_at` (and slide the expiry) once an hour, so page loads don't write. */
export const TOUCH_AFTER_MS = 60 * 60 * 1000;

export const sessionExpiry = (remember: boolean, now = new Date()) =>
  new Date(now.getTime() + (remember ? REMEMBER_MS : SHORT_SESSION_MS));

/** Mark a session seen; slides a remembered session's expiry. Returns whether it wrote. */
export function touchSession(
  db: Database,
  s: { id: string; lastSeenAt: Date; remember: boolean },
  now = new Date(),
): boolean {
  if (now.getTime() - s.lastSeenAt.getTime() <= TOUCH_AFTER_MS) return false;
  db.update(sessions)
    .set(
      s.remember ? { lastSeenAt: now, expiresAt: sessionExpiry(true, now) } : { lastSeenAt: now },
    )
    .where(eq(sessions.id, s.id))
    .run();
  return true;
}

export type DeviceRow = Pick<
  typeof sessions.$inferSelect,
  'id' | 'userAgent' | 'createdAt' | 'lastSeenAt' | 'expiresAt' | 'remember' | 'method'
>;

/** Signed-in devices, most recently used first. */
export function listSessions(db: Database, userId: string, now = new Date()): DeviceRow[] {
  return db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
      remember: sessions.remember,
      method: sessions.method,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, now)))
    .orderBy(desc(sessions.lastSeenAt))
    .all();
}

export function revokeSession(db: Database, userId: string, id: string): boolean {
  return (
    db
      .delete(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, userId)))
      .run().changes > 0
  );
}

export function revokeOtherSessions(db: Database, userId: string, keepId: string): number {
  return db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId)))
    .run().changes;
}
