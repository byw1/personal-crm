'use server';

import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { STABLE } from '@crm/brand';
import { hashPassword, verifyPassword } from '@crm/core';
import {
  and,
  count,
  createSavedCodes,
  createShortCode,
  eq,
  gt,
  ownerAccount,
  recoveryCodes,
  redeemRecoveryCode,
  securityEvents,
  sessions,
  users,
} from '@crm/db';
import type { FormState } from './auth-actions';
import { db } from './db';
import { forgetDevices } from './model/known-devices';
import { reviewSignIn } from './model/security-log';
import { revokeSession } from './model/sessions';
import { alertEmail, emailProblem, sendEmail } from './notify/email';
import { securityAlert } from './notify/security';
import { runJob } from './jobs/host';
import { loadNotifySettings } from './notify/settings';
import { passwordProblem, setPassword } from './password';
import { clientKey, signInLimiter, waitMessage } from './rate-limit';
import { noteSecurity } from './security-context';
import { createSession, currentSessionId, hashToken, requireUser } from './session';

/** Changing a password, recovering one, and answering "was this you?". */

export type SavedState = { error?: string; saved?: boolean } | undefined;

const field = (form: FormData, key: string) => String(form.get(key) ?? '');

export async function changePassword(_prev: SavedState, form: FormData): Promise<SavedState> {
  const user = await requireUser();
  const next = field(form, 'password');
  const problem = passwordProblem(next);
  if (problem) return { error: problem };

  // The same limit as signing in, so an unlocked laptop isn't a place to guess.
  const client = clientKey(await headers());
  const wait = signInLimiter.retryAfter(client);
  if (wait > 0) return { error: waitMessage(wait) };
  const row = db()
    .select({ hash: users.passwordHash })
    .from(users)
    .where(eq(users.id, user.id))
    .get();
  if (!row || !(await verifyPassword(field(form, 'current'), row.hash))) {
    signInLimiter.fail(client);
    await noteSecurity({ kind: 'sign_in_failed', detail: 'Changing the password' });
    return { error: 'That isn’t your current password.' };
  }
  signInLimiter.succeed(client);
  await setPassword(user.id, next);
  revalidatePath('/settings/sign-in');
  return { saved: true };
}

/** Ten new codes to print or save. Shown once; earlier ones stop working. */
export async function makeRecoveryCodes(): Promise<string[]> {
  const user = await requireUser();
  const codes = createSavedCodes(db(), user.id);
  await noteSecurity({ kind: 'recovery_codes_made' });
  revalidatePath('/settings/sign-in');
  return codes;
}

/** Can a code be emailed? Only when email is set up in Settings → Notifications. */
export async function canEmailCode(): Promise<boolean> {
  const s = loadNotifySettings(db());
  return s.channels.email && !emailProblem(s.email);
}

const EMAILS_PER_HOUR = 3;

/**
 * Email a code to the address the digest goes to. A code rather than a link:
 * nothing here knows for certain which address the CRM is meant to be on, and
 * a link built from the request could be pointed somewhere else.
 */
export async function emailRecoveryCode(): Promise<{ ok: boolean; message: string }> {
  const owner = ownerAccount(db());
  if (!owner || !(await canEmailCode())) {
    return { ok: false, message: 'Email isn’t set up on this CRM.' };
  }
  const sent = db()
    .select({ n: count() })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.kind, 'recovery_requested'),
        gt(securityEvents.createdAt, new Date(Date.now() - 3_600_000)),
      ),
    )
    .get();
  if ((sent?.n ?? 0) >= EMAILS_PER_HOUR) {
    return { ok: false, message: 'A few codes were sent already. Check your email, or try later.' };
  }
  await noteSecurity({ kind: 'recovery_requested' });
  const code = createShortCode(db(), owner.id, 'email');
  try {
    await sendEmail(
      loadNotifySettings(db()).email,
      alertEmail(
        {
          title: 'Your recovery code',
          body: `Enter ${code} on the “Forgot your password?” screen to set a new password. It works once, for 15 minutes.\n\nIf you didn’t ask for this, ignore it: nothing has changed.`,
        },
        null,
      ),
    );
  } catch (err) {
    console.error('[recovery] sending the code failed:', err instanceof Error ? err.message : err);
    return { ok: false, message: 'The email couldn’t be sent. Use another way below.' };
  }
  return { ok: true, message: 'Sent. Check the inbox your daily digest goes to.' };
}

/** Set a new password with a one-time code, sign everything else out, and sign in. */
export async function recoverAccount(_prev: FormState, form: FormData): Promise<FormState> {
  const code = field(form, 'code');
  const password = field(form, 'password');
  const values = { code };
  // Check the password first: a code only works once, and shouldn't be spent on a typo.
  const problem = passwordProblem(password);
  if (problem) return { error: problem, values };

  const client = clientKey(await headers());
  const wait = signInLimiter.retryAfter(client);
  if (wait > 0) return { error: waitMessage(wait), values };
  const passwordHash = await hashPassword(password);
  const used = db().transaction((tx) => {
    const d = tx as unknown as ReturnType<typeof db>;
    const hit = redeemRecoveryCode(d, code);
    if (!hit) return null;
    d.update(users).set({ passwordHash }).where(eq(users.id, hit.userId)).run();
    d.delete(sessions).where(eq(sessions.userId, hit.userId)).run();
    // Any other short-lived code in flight is done with too.
    for (const kind of ['email', 'machine'] as const) {
      d.delete(recoveryCodes)
        .where(and(eq(recoveryCodes.userId, hit.userId), eq(recoveryCodes.kind, kind)))
        .run();
    }
    return hit;
  });
  if (!used) {
    signInLimiter.fail(client);
    await noteSecurity({ kind: 'recovery_failed' });
    return { error: 'That code is wrong, already used or too old.', values };
  }
  signInLimiter.succeed(client);
  const how = {
    saved: 'with a saved code',
    email: 'with an emailed code',
    machine: 'from the machine it runs on',
  }[used.kind];
  await noteSecurity({ kind: 'password_recovered', detail: how });
  try {
    securityAlert(db(), {
      title: 'Your password was reset',
      body: `It was reset ${how}, and every device was signed out. If that wasn’t you, reset it again now.`,
      url: '/settings/sign-in',
    });
    void runJob('notify').catch(() => {});
  } catch (err) {
    console.error('[recovery] alert failed:', err);
  }
  await createSession(used.userId);
  redirect('/settings/sign-in?recovered=1');
}

// ─── Was this you? ────────────────────────────────────────────────────────────

export async function confirmSignIn(id: string): Promise<void> {
  await requireUser();
  reviewSignIn(db(), id, await currentSessionId());
  revalidatePath('/');
  revalidatePath('/settings/sign-in');
}

/** "No, sign it out": ends that session, then sends you to change your password. */
export async function rejectSignIn(id: string): Promise<void> {
  const user = await requireUser();
  const row = reviewSignIn(db(), id, await currentSessionId());
  if (row) {
    if (row.sessionId) revokeSession(db(), user.id, row.sessionId);
    const mine = (await cookies()).get(STABLE.deviceCookie)?.value;
    forgetDevices(db(), user.id, mine ? hashToken(mine) : null);
    await noteSecurity({ kind: 'device_signed_out', detail: 'You said it wasn’t you' });
  }
  redirect('/settings/sign-in?stranger=1');
}
