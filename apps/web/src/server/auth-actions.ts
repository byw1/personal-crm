'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from '@crm/core';
import { eq, sql, users } from '@crm/db';
import { db } from './db';
import { createSession, destroySession, hasOwner } from './session';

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
 * account exists; a transaction-scoped advisory lock stops two browsers
 * racing to become the owner.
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

  const userId = await db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('crm:setup'))`);
    const existing = await tx.select({ id: users.id }).from(users).limit(1);
    if (existing.length > 0) return null;
    const [row] = await tx
      .insert(users)
      .values({ name, email, passwordHash, role: 'owner' })
      .returning({ id: users.id });
    return row?.id ?? null;
  });
  if (!userId) redirect('/login');

  await createSession(userId);
  redirect('/');
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1),
});

export async function login(_prev: FormState, form: FormData): Promise<FormState> {
  const wrong = { error: 'That email and password don’t match.', values: keep(form, 'email') };
  const parsed = loginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return wrong;
  if (!(await hasOwner())) redirect('/setup');

  const user = await db().query.users.findFirst({ where: eq(users.email, parsed.data.email) });
  // Hash anyway when the email is unknown, so timing doesn't reveal which emails exist.
  const ok = user
    ? await verifyPassword(parsed.data.password, user.passwordHash)
    : (await hashPassword(parsed.data.password), false);
  if (!user || !ok) return wrong;

  await createSession(user.id);
  redirect('/');
}

export async function logout(): Promise<void> {
  await destroySession();
  redirect('/login');
}
