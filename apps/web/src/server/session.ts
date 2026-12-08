import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { STABLE } from '@crm/brand';
import { and, count, eq, gt, sessions, users } from '@crm/db';
import { db } from './db';

const SESSION_DAYS = 30;
/** Only touch `last_seen_at` once an hour, so page loads don't write. */
const TOUCH_AFTER_MS = 60 * 60 * 1000;

export type SessionUser = { id: string; email: string; name: string | null; role: string };

const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

/** Is the site being served over https? Decides the cookie's `secure` flag. */
async function isHttps(): Promise<boolean> {
  const h = await headers();
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (proto) return proto === 'https';
  return (process.env.APP_URL ?? '').startsWith('https://');
}

export async function createSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const ua = (await headers()).get('user-agent')?.slice(0, 300) ?? null;
  await db()
    .insert(sessions)
    .values({ id: hashToken(token), userId, expiresAt, userAgent: ua });
  (await cookies()).set(STABLE.sessionCookie, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttps(),
    path: '/',
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(STABLE.sessionCookie)?.value;
  if (token)
    await db()
      .delete(sessions)
      .where(eq(sessions.id, hashToken(token)));
  jar.delete(STABLE.sessionCookie);
}

/** The signed-in user, or null. Never throws for a bad or expired cookie. */
export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(STABLE.sessionCookie)?.value;
  if (!token) return null;
  const id = hashToken(token);
  const [row] = await db()
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      lastSeenAt: sessions.lastSeenAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  if (Date.now() - row.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
    await db().update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, id));
  }
  const { lastSeenAt: _seen, ...user } = row;
  return user;
}

/** Has the owner account been created yet? */
export async function hasOwner(): Promise<boolean> {
  const [row] = await db().select({ n: count() }).from(users);
  return (row?.n ?? 0) > 0;
}

/** For pages that need a signed-in user: sends people to setup or sign-in otherwise. */
export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (user) return user;
  redirect((await hasOwner()) ? '/login' : '/setup');
}
