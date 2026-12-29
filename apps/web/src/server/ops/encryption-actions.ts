'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { verifyPassword } from '@crm/core';
import {
  currentRecoveryKey,
  decryptDatabase,
  encryptDatabase,
  encryptionStatus,
  eq,
  getDb,
  keyFromEnvironment,
  lockOlderBackups,
  newRecoveryKey,
  parseRecoveryKey,
  users,
} from '@crm/db';
import type { ActionState } from '@/server/actions';
import { clientKey, signInLimiter, waitMessage } from '@/server/rate-limit';
import { noteSecurity } from '@/server/security-context';
import { requireUser } from '@/server/session';
import { withJobsStopped } from '../jobs/host';
import { exclusive } from './backup-runner';

/** Alone with the database: no backup running, and no jobs process holding the file. */
const alone = <T>(fn: () => Promise<T>) => exclusive(() => withJobsStopped(fn));

/**
 * Settings → Backups → Encrypt this CRM. Turning it on or off, and showing the
 * recovery key, ask for the password again: a browser left signed in
 * shouldn't be enough to read the key or strip the encryption.
 */

/** Null when the password is right, otherwise what to say. Shares sign-in's limit. */
async function wrongPassword(userId: string, form: FormData): Promise<string | null> {
  const client = clientKey(await headers());
  const wait = signInLimiter.retryAfter(client);
  if (wait > 0) return waitMessage(wait);
  const user = getDb()
    .select({ hash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (user && (await verifyPassword(String(form.get('password') ?? ''), user.hash))) {
    signInLimiter.succeed(client);
    return null;
  }
  signInLimiter.fail(client);
  await noteSecurity({ kind: 'sign_in_failed', detail: 'Encryption settings' });
  return 'That isn’t your password.';
}

const keyShown = (key: string): ActionState => ({ ok: true, values: { key } });

/** Step 1: a new key to write down. Nothing is changed or saved yet. */
export async function newRecoveryKeyAction(): Promise<ActionState> {
  await requireUser();
  return keyShown(newRecoveryKey());
}

/** Step 2: encrypt, once the key has been written down. */
export async function encryptDatabaseAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const given = keyFromEnvironment();
  const key = given ?? parseRecoveryKey(String(form.get('key') ?? ''));
  if (!key) return { error: 'Start again to get a recovery key.' };
  if (!given) {
    const typed = String(form.get('last') ?? '')
      .trim()
      .toUpperCase();
    if (typed !== key.slice(-4)) {
      return { error: 'Those aren’t the last four characters of your recovery key.' };
    }
  }
  const wrong = await wrongPassword(user.id, form);
  if (wrong) return { error: wrong };
  try {
    const failed = await alone(async () => {
      await encryptDatabase(key);
      return form.get('older') === 'on' ? (await lockOlderBackups()).failed : [];
    });
    await noteSecurity({ kind: 'encryption_on' });
    revalidatePath('/settings', 'layout');
    if (failed.length) {
      return {
        ok: true,
        error: `Your data is encrypted, but ${failed.length} older backup${failed.length === 1 ? ' wasn’t' : 's weren’t'} locked: ${failed[0]!.error}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

export async function decryptDatabaseAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const wrong = await wrongPassword(user.id, form);
  if (wrong) return { error: wrong };
  try {
    await alone(() => decryptDatabase());
    await noteSecurity({ kind: 'encryption_off' });
    revalidatePath('/settings', 'layout');
    return { ok: true };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

export async function showRecoveryKeyAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const wrong = await wrongPassword(user.id, form);
  if (wrong) return { error: wrong };
  const key = encryptionStatus().on ? currentRecoveryKey() : null;
  if (!key) return { error: 'Your data isn’t encrypted.' };
  await noteSecurity({ kind: 'recovery_key_shown' });
  return keyShown(key);
}

export async function lockOlderBackupsAction(): Promise<ActionState> {
  await requireUser();
  try {
    const { failed } = await alone(() => lockOlderBackups());
    revalidatePath('/settings/backups');
    return failed.length ? { error: `${failed[0]!.name}: ${failed[0]!.error}` } : { ok: true };
  } catch (err) {
    return { error: (err as Error).message };
  }
}
