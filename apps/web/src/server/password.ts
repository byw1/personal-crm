import 'server-only';
import { eq, users } from '@crm/db';
import { hashPassword, MIN_PASSWORD_LENGTH } from '@crm/core';
import { db } from './db';
import { revokeOtherSessions } from './model/sessions';
import { noteSecurity } from './security-context';
import { currentSessionId } from './session';

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 200) return 'Use at most 200 characters.';
  return null;
}

/** Save a new password for the signed-in owner and sign every other device out. */
export async function setPassword(userId: string, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  db().update(users).set({ passwordHash }).where(eq(users.id, userId)).run();
  revokeOtherSessions(db(), userId, (await currentSessionId()) ?? '');
  await noteSecurity({ kind: 'password_changed' });
}
