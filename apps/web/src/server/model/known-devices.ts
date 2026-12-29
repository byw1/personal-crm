import { and, eq, knownDevices, type Database } from '@crm/db';

/** Mark a browser as having signed in. Returns whether it's the first time. */
export function rememberDevice(
  db: Database,
  d: { id: string; userId: string; userAgent: string | null },
  now = new Date(),
): boolean {
  const seen = db
    .update(knownDevices)
    .set({ lastSeenAt: now, userAgent: d.userAgent })
    .where(and(eq(knownDevices.id, d.id), eq(knownDevices.userId, d.userId)))
    .run();
  if (seen.changes > 0) return false;
  db.insert(knownDevices)
    .values({ ...d, createdAt: now, lastSeenAt: now })
    .onConflictDoNothing()
    .run();
  return true;
}

/** "That wasn't me": the next sign-in from that browser counts as new again. */
export function forgetDevices(db: Database, userId: string, keepId: string | null): void {
  for (const d of db.select().from(knownDevices).where(eq(knownDevices.userId, userId)).all()) {
    if (d.id !== keepId) db.delete(knownDevices).where(eq(knownDevices.id, d.id)).run();
  }
}
