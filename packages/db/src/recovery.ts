import { createHash, randomInt } from 'node:crypto';
import { and, asc, eq, gt, isNull, lt, or } from 'drizzle-orm';
import type { Database } from './client.js';
import { recoveryCodes, users } from './schema/index.js';

/**
 * One-time codes for setting a new password without the old one. They live
 * here, not in the web app, so the reset command (src/reset-password.ts) can
 * make one with nothing but the database.
 */

export const SAVED_CODES = 10;
export const SHORT_CODE_MS = 15 * 60_000;

/** No 0/O, 1/I/L or U: easy to read off paper. 30 letters, 12 of them: 58 bits. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12;

export type RecoveryKind = (typeof recoveryCodes.$inferSelect)['kind'];

const newCode = () =>
  Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)])
    .join('')
    .replace(/(.{4})(?=.)/g, '$1-');

/** Spaces, dashes and case don't matter when typing a code in. */
export const normalizeRecoveryCode = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, '');

const hashCode = (code: string) =>
  createHash('sha256')
    .update(`recovery:${normalizeRecoveryCode(code)}`)
    .digest('hex');

/** Ten fresh codes to print; any earlier printed ones stop working. */
export function createSavedCodes(db: Database, userId: string): string[] {
  const codes = Array.from({ length: SAVED_CODES }, newCode);
  db.transaction((tx) => {
    tx.delete(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.kind, 'saved')))
      .run();
    for (const code of codes) {
      tx.insert(recoveryCodes)
        .values({ userId, kind: 'saved', codeHash: hashCode(code) })
        .run();
    }
  });
  return codes;
}

/** One code that works for 15 minutes. A newer one of the same kind replaces it. */
export function createShortCode(
  db: Database,
  userId: string,
  kind: 'email' | 'machine',
  now = new Date(),
): string {
  const code = newCode();
  db.transaction((tx) => {
    tx.delete(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.kind, kind)))
      .run();
    tx.insert(recoveryCodes)
      .values({
        userId,
        kind,
        codeHash: hashCode(code),
        createdAt: now,
        expiresAt: new Date(now.getTime() + SHORT_CODE_MS),
      })
      .run();
  });
  return code;
}

/** Use a code up. Returns whose it was, or null if it's wrong, used or too old. */
export function redeemRecoveryCode(
  db: Database,
  code: string,
  now = new Date(),
): { userId: string; kind: RecoveryKind } | null {
  if (normalizeRecoveryCode(code).length !== LENGTH) return null;
  return (
    db
      .update(recoveryCodes)
      .set({ usedAt: now })
      .where(
        and(
          eq(recoveryCodes.codeHash, hashCode(code)),
          isNull(recoveryCodes.usedAt),
          or(isNull(recoveryCodes.expiresAt), gt(recoveryCodes.expiresAt, now)),
        ),
      )
      .returning({ userId: recoveryCodes.userId, kind: recoveryCodes.kind })
      .get() ?? null
  );
}

/** Forget codes that can't be used any more: the short-lived ones, past their time. */
export function pruneRecoveryCodes(db: Database, now = new Date()): void {
  db.delete(recoveryCodes).where(lt(recoveryCodes.expiresAt, now)).run();
}

export function savedCodesStatus(
  db: Database,
  userId: string,
): { left: number; madeAt: Date | null } {
  const rows = db
    .select({ usedAt: recoveryCodes.usedAt, createdAt: recoveryCodes.createdAt })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.kind, 'saved')))
    .all();
  return { left: rows.filter((r) => !r.usedAt).length, madeAt: rows[0]?.createdAt ?? null };
}

/** The account a code is for: the CRM has one owner. */
export function ownerAccount(db: Database): { id: string; email: string } | null {
  return (
    db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.role, 'owner'))
      .orderBy(asc(users.createdAt))
      .get() ?? null
  );
}
