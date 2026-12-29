import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  securityEvents,
  sql,
  type Database,
  type SecurityEventRow,
} from '@crm/db';

/**
 * The security log (Settings → Sign-in → Activity): who signed in, which keys
 * were used and from where, what was exported. Pure of Next, so tests run it
 * on an in-memory database.
 */

export const SECURITY_KINDS = {
  signed_in: { label: 'Signed in', group: 'sign-in' },
  sign_in_failed: { label: 'Wrong password or passkey', group: 'sign-in' },
  signed_out: { label: 'Signed out', group: 'sign-in' },
  device_signed_out: { label: 'Signed a device out', group: 'sign-in' },
  password_changed: { label: 'Password changed', group: 'sign-in' },
  password_recovered: { label: 'Password reset with a code', group: 'sign-in' },
  recovery_failed: { label: 'Wrong recovery code', group: 'sign-in' },
  recovery_requested: { label: 'Recovery code sent', group: 'sign-in' },
  recovery_codes_made: { label: 'Recovery codes made', group: 'sign-in' },
  encryption_on: { label: 'Encryption turned on', group: 'sign-in' },
  encryption_off: { label: 'Encryption turned off', group: 'sign-in' },
  recovery_key_shown: { label: 'Recovery key shown', group: 'sign-in' },
  passkey_added: { label: 'Passkey added', group: 'sign-in' },
  passkey_removed: { label: 'Passkey removed', group: 'sign-in' },
  key_made: { label: 'Key made', group: 'keys' },
  key_used: { label: 'Key used', group: 'keys' },
  key_renewed: { label: 'Key renewed', group: 'keys' },
  key_revoked: { label: 'Key revoked', group: 'keys' },
  key_refused: { label: 'Key refused', group: 'keys' },
  phone_paired: { label: 'iPhone paired', group: 'keys' },
  phone_unpaired: { label: 'iPhone unpaired', group: 'keys' },
  exported: { label: 'Exported', group: 'exports' },
} as const;

export type SecurityKind = keyof typeof SECURITY_KINDS;
export type SecurityGroup = (typeof SECURITY_KINDS)[SecurityKind]['group'];

export const securityLabel = (kind: string) => SECURITY_KINDS[kind as SecurityKind]?.label ?? kind;

/** Kinds that repeat: the same thing from the same place shares one row for this long. */
const MERGE_MS: Partial<Record<SecurityKind, number>> = {
  key_used: 24 * 3_600_000,
  key_refused: 3_600_000,
  sign_in_failed: 3_600_000,
  recovery_failed: 3_600_000,
};
/** A key in steady use moves its row on at most this often, not on every call. */
const USED_EVERY_MS = 60_000;

export interface SecurityEventInput {
  kind: SecurityKind;
  detail?: string | null;
  address?: string | null;
  userAgent?: string | null;
  keyId?: string | null;
  sessionId?: string | null;
  needsReview?: boolean;
}

export function logSecurity(db: Database, e: SecurityEventInput, now = new Date()): string {
  const detail = e.detail?.slice(0, 200) ?? null;
  const address = e.address?.slice(0, 100) ?? null;
  const userAgent = e.userAgent?.slice(0, 300) ?? null;
  const keyId = e.keyId ?? null;
  const merge = MERGE_MS[e.kind];
  if (merge) {
    const same = <C extends Parameters<typeof eq>[0]>(col: C, v: string | null) =>
      v === null ? isNull(col as never) : eq(col as never, v as never);
    const row = db
      .select()
      .from(securityEvents)
      .where(
        and(
          eq(securityEvents.kind, e.kind),
          same(securityEvents.keyId, keyId),
          same(securityEvents.address, address),
          same(securityEvents.userAgent, userAgent),
          gt(securityEvents.createdAt, new Date(now.getTime() - merge)),
        ),
      )
      .orderBy(desc(securityEvents.createdAt))
      .get();
    if (row) {
      if (e.kind === 'key_used' && now.getTime() - row.lastAt.getTime() < USED_EVERY_MS) {
        return row.id;
      }
      db.update(securityEvents)
        .set({ count: sql`${securityEvents.count} + 1`, lastAt: now })
        .where(eq(securityEvents.id, row.id))
        .run();
      return row.id;
    }
  }
  return db
    .insert(securityEvents)
    .values({
      kind: e.kind,
      detail,
      address,
      userAgent,
      keyId,
      sessionId: e.sessionId ?? null,
      needsReview: e.needsReview ?? false,
      createdAt: now,
      lastAt: now,
    })
    .returning({ id: securityEvents.id })
    .get().id;
}

export function listSecurity(
  db: Database,
  opts: { group?: SecurityGroup; limit?: number; offset?: number } = {},
): { events: SecurityEventRow[]; more: boolean } {
  const limit = opts.limit ?? 50;
  const kinds = Object.entries(SECURITY_KINDS)
    .filter(([, v]) => v.group === opts.group)
    .map(([k]) => k);
  const rows = db
    .select()
    .from(securityEvents)
    .where(opts.group ? inArray(securityEvents.kind, kinds) : undefined)
    .orderBy(desc(securityEvents.lastAt), desc(securityEvents.id))
    .limit(limit + 1)
    .offset(opts.offset ?? 0)
    .all();
  return { events: rows.slice(0, limit), more: rows.length > limit };
}

/** How long "was this you?" stays on Today if nobody answers. */
const REVIEW_MS = 30 * 86_400_000;

/**
 * Sign-ins waiting for "was this you?". Never the one looking: a stranger
 * mustn't be able to answer for themselves, so it's asked on your other
 * devices.
 */
export function signInsToReview(
  db: Database,
  currentSession: string | null,
  now = new Date(),
): SecurityEventRow[] {
  return db
    .select()
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.needsReview, true),
        gt(securityEvents.createdAt, new Date(now.getTime() - REVIEW_MS)),
        currentSession
          ? or(isNull(securityEvents.sessionId), ne(securityEvents.sessionId, currentSession))
          : undefined,
      ),
    )
    .orderBy(desc(securityEvents.createdAt))
    .limit(5)
    .all();
}

/** Answer "was this you?". Returns the row, or null if it isn't this session's to answer. */
export function reviewSignIn(
  db: Database,
  id: string,
  currentSession: string | null,
): SecurityEventRow | null {
  const row = signInsToReview(db, currentSession).find((r) => r.id === id);
  if (!row) return null;
  db.update(securityEvents).set({ needsReview: false }).where(eq(securityEvents.id, id)).run();
  return row;
}

/** Keep a year. */
export function pruneSecurity(db: Database, now = Date.now()): void {
  db.delete(securityEvents)
    .where(lt(securityEvents.lastAt, new Date(now - 365 * 86_400_000)))
    .run();
}
