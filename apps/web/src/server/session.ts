import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { STABLE } from '@crm/brand';
import { and, count, eq, gt, sessions, users } from '@crm/db';
import { db } from './db';
import { rememberDevice } from './model/known-devices';
import { logSecurity } from './model/security-log';
import { newDeviceAlert } from './notify/security';
import { runJob } from './jobs/host';
import { requestSource } from './security-context';
import { sessionExpiry, touchSession } from './model/sessions';

/**
 * A remembered device's cookie outlives any server-side expiry (400 days is
 * the most browsers keep); the `sessions` row decides when it really ends,
 * which lets the 90 days slide without re-setting the cookie on every visit.
 */
const REMEMBERED_COOKIE_SECONDS = 400 * 24 * 60 * 60;

export type SessionUser = { id: string; email: string; name: string | null; role: string };

export const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

/** Is the site being served over https? Decides the cookie's `secure` flag. */
export async function isHttps(): Promise<boolean> {
  const h = await headers();
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (proto) return proto === 'https';
  return (process.env.APP_URL ?? '').startsWith('https://');
}

export async function createSession(
  userId: string,
  opts: {
    remember?: boolean;
    method?: 'password' | 'passkey';
    /** The account was just created: the first device is never a surprise. */
    firstRun?: boolean;
  } = {},
): Promise<void> {
  const remember = opts.remember ?? true;
  const token = randomBytes(32).toString('base64url');
  const { address, userAgent } = await requestSource();
  const ua = userAgent?.slice(0, 300) ?? null;
  const method = opts.method ?? 'password';
  await db()
    .insert(sessions)
    .values({
      id: hashToken(token),
      userId,
      expiresAt: sessionExpiry(remember),
      userAgent: ua,
      remember,
      method,
    });
  const isNew = (await markDevice(userId, ua)) && !opts.firstRun;
  logSecurity(db(), {
    kind: 'signed_in',
    detail: method,
    address,
    userAgent: ua,
    sessionId: hashToken(token),
    needsReview: isNew,
  });
  if (isNew) {
    try {
      newDeviceAlert(db(), { userAgent: ua, address, method });
      void runJob('notify').catch(() => {});
    } catch (err) {
      // An alert that can't be made mustn't stop you signing in.
      console.error('[security] new device alert failed:', err);
    }
  }
  (await cookies()).set(STABLE.sessionCookie, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttps(),
    path: '/',
    // Unticked "remember": a browser-session cookie, gone when the browser closes.
    ...(remember ? { maxAge: REMEMBERED_COOKIE_SECONDS } : {}),
  });
}

/**
 * Give this browser its device cookie, or recognise the one it has. Returns
 * whether it's new here. The cookie proves nothing: it only decides whether a
 * sign-in is worth an alert, and signing out leaves it.
 */
async function markDevice(userId: string, userAgent: string | null): Promise<boolean> {
  const jar = await cookies();
  const id = jar.get(STABLE.deviceCookie)?.value || randomBytes(32).toString('base64url');
  jar.set(STABLE.deviceCookie, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttps(),
    path: '/',
    maxAge: REMEMBERED_COOKIE_SECONDS,
  });
  return rememberDevice(db(), { id: hashToken(id), userId, userAgent });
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

/** The id of this browser's session row, or null. */
export async function currentSessionId(): Promise<string | null> {
  const token = (await cookies()).get(STABLE.sessionCookie)?.value;
  return token ? hashToken(token) : null;
}

/** The signed-in user, or null. Never throws for a bad or expired cookie. */
export async function currentUser(): Promise<SessionUser | null> {
  const id = await currentSessionId();
  if (!id) return null;
  const [row] = await db()
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      lastSeenAt: sessions.lastSeenAt,
      remember: sessions.remember,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  touchSession(db(), { id, lastSeenAt: row.lastSeenAt, remember: row.remember });
  const { lastSeenAt: _seen, remember: _remember, ...user } = row;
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
