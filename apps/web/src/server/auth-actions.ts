'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { countryFromLanguages, hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from '@crm/core';
import { eq, users } from '@crm/db';
import { db } from './db';
import { runJob } from './jobs/host';
import { saveRegion } from './model/region';
import { afterSignIn, shouldOfferPasskey } from './passkey-context';
import { clientKey, signInLimiter, waitMessage } from './rate-limit';
import { noteSecurity } from './security-context';
import { createSession, currentUser, destroySession, hasOwner } from './session';

/**
 * What a form gets back after a failed submit. React resets a form after its
 * action runs, so the fields people typed (never the password) come back too.
 */
export type FormState = { error?: string; values?: Record<string, string> } | undefined;

const keep = (form: FormData, ...keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, String(form.get(k) ?? '')]));

const setupSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
    .max(200),
});

/**
 * First run: create the owner account and sign them in. Only works while no
 * account exists; an immediate transaction (SQLite's write lock) stops two
 * browsers racing to become the owner.
 */
export async function setupOwner(_prev: FormState, form: FormData): Promise<FormState> {
  const parsed = setupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? 'Check the form.',
      values: keep(form, 'name', 'email'),
    };
  }
  const { name, email, password } = parsed.data;
  const passwordHash = await hashPassword(password);

  const userId = db().transaction(
    (tx) => {
      const existing = tx.select({ id: users.id }).from(users).limit(1).get();
      if (existing) return null;
      const row = tx
        .insert(users)
        .values({ name, email, passwordHash, role: 'owner' })
        .returning({ id: users.id })
        .get();
      return row?.id ?? null;
    },
    { behavior: 'immediate' },
  );
  if (!userId) redirect('/login');
  // Dates and phone numbers start out as this browser's country writes them.
  const country = countryFromLanguages((await headers()).get('accept-language'));
  if (country && saveRegion(db(), { country })) await runJob('region');

  await createSession(userId, { firstRun: true });
  // First run: offer a passkey where it works, then offer to bring in contacts.
  const welcome = '/import?welcome=1';
  redirect(
    (await shouldOfferPasskey(userId))
      ? `/passkey-setup?next=${encodeURIComponent(welcome)}`
      : welcome,
  );
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1),
  remember: z.string().optional(),
});

export async function login(_prev: FormState, form: FormData): Promise<FormState> {
  const wrong = {
    error: 'That email and password don’t match.',
    values: keep(form, 'email', 'remember'),
  };
  const parsed = loginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return wrong;
  if (!(await hasOwner())) redirect('/setup');

  const client = clientKey(await headers());
  const wait = signInLimiter.retryAfter(client);
  if (wait > 0) return { ...wrong, error: waitMessage(wait) };

  const user = await db().query.users.findFirst({ where: eq(users.email, parsed.data.email) });
  // Hash anyway when the email is unknown, so timing doesn't reveal which emails exist.
  const ok = user
    ? await verifyPassword(parsed.data.password, user.passwordHash)
    : (await hashPassword(parsed.data.password), false);
  if (!user || !ok) {
    signInLimiter.fail(client);
    await noteSecurity({ kind: 'sign_in_failed' });
    return wrong;
  }
  signInLimiter.succeed(client);

  await createSession(user.id, { remember: parsed.data.remember === 'on', method: 'password' });
  // First password sign-in on a phone or Mac: offer Face ID / Touch ID for next time.
  const next = afterSignIn(String(form.get('next') ?? ''));
  redirect(
    (await shouldOfferPasskey(user.id))
      ? `/passkey-setup${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}`
      : next,
  );
}

export async function logout(): Promise<void> {
  if (await currentUser()) await noteSecurity({ kind: 'signed_out' });
  await destroySession();
  // `bye` tells the sign-in page to clear unsaved drafts too. A session that
  // merely ran out keeps them.
  redirect('/login?bye=1');
}
