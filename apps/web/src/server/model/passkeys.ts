import { and, asc, authChallenges, eq, lt, passkeys, type Database } from '@crm/db';

/** Database side of passkeys. Pure of Next, so tests run it on an in-memory database. */

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type ChallengeRow = typeof authChallenges.$inferSelect;
export type PasskeyRow = typeof passkeys.$inferSelect;

export function saveChallenge(
  db: Database,
  c: Omit<ChallengeRow, 'expiresAt'>,
  now = new Date(),
): void {
  db.delete(authChallenges).where(lt(authChallenges.expiresAt, now)).run();
  db.insert(authChallenges)
    .values({ ...c, expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS) })
    .run();
}

/**
 * Use up a challenge: returns it once, if it exists, is unexpired and was
 * made for this purpose; deletes it either way so it can't be replayed.
 */
export function takeChallenge(
  db: Database,
  challenge: string,
  purpose: ChallengeRow['purpose'],
  now = new Date(),
): ChallengeRow | null {
  const row = db
    .delete(authChallenges)
    .where(eq(authChallenges.challenge, challenge))
    .returning()
    .get();
  if (!row || row.purpose !== purpose || row.expiresAt <= now) return null;
  return row;
}

export function findPasskey(db: Database, credentialId: string): PasskeyRow | null {
  return db.select().from(passkeys).where(eq(passkeys.credentialId, credentialId)).get() ?? null;
}

export function listPasskeys(db: Database, userId: string, rpId?: string): PasskeyRow[] {
  return db
    .select()
    .from(passkeys)
    .where(
      rpId
        ? and(eq(passkeys.userId, userId), eq(passkeys.rpId, rpId))
        : eq(passkeys.userId, userId),
    )
    .orderBy(asc(passkeys.createdAt))
    .all();
}

export function addPasskey(db: Database, p: typeof passkeys.$inferInsert): string {
  return db.insert(passkeys).values(p).returning({ id: passkeys.id }).get()!.id;
}

/** After a sign-in: keep the signature counter and backup state current. */
export function markPasskeyUsed(
  db: Database,
  id: string,
  info: { counter: number; backedUp: boolean },
  now = new Date(),
): void {
  db.update(passkeys)
    .set({ counter: info.counter, backedUp: info.backedUp, lastUsedAt: now })
    .where(eq(passkeys.id, id))
    .run();
}

export function renamePasskey(db: Database, userId: string, id: string, name: string): boolean {
  const clean = name.trim().slice(0, 80);
  if (!clean) return false;
  const r = db
    .update(passkeys)
    .set({ name: clean })
    .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
    .run();
  return r.changes > 0;
}

export function deletePasskey(db: Database, userId: string, id: string): boolean {
  const r = db
    .delete(passkeys)
    .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
    .run();
  return r.changes > 0;
}
