import 'server-only';
import { cookies, headers } from 'next/headers';
import { passkeyContext, type PasskeyContext } from '@crm/core';
import { db } from './db';
import { listPasskeys } from './model/passkeys';

/** Set when someone says "not now" to the Face ID / Touch ID offer after a password sign-in. */
export const SKIP_OFFER_COOKIE = 'crm_passkey_offer';

/** Where passkeys work for this request: its RP ID and origin, or why not. */
export async function requestPasskeyContext(): Promise<PasskeyContext> {
  const h = await headers();
  return passkeyContext({
    host: h.get('host'),
    forwardedHost: h.get('x-forwarded-host'),
    forwardedProto: h.get('x-forwarded-proto'),
    appUrl: process.env.APP_URL ?? null,
  });
}

/**
 * Should a password sign-in go on to offer Face ID / Touch ID? Yes when
 * passkeys work at this address, there's none for it yet, and this browser
 * hasn't said "not now".
 */
export async function shouldOfferPasskey(userId: string): Promise<boolean> {
  if ((await cookies()).get(SKIP_OFFER_COOKIE)) return false;
  const ctx = await requestPasskeyContext();
  if (!ctx.supported) return false;
  return listPasskeys(db(), userId, ctx.rpId).length === 0;
}

/** Where sign-in may lead besides Today: only the "connect an app" question. */
export function afterSignIn(next: string | null | undefined): string {
  return next?.startsWith('/connect/authorize?') ? next : '/';
}

/** Only same-site paths, so `?next=` can't send anyone elsewhere. */
export function safeNext(next: string | null | undefined): string {
  if (!next) return '/';
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}
