'use server';

import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { BRAND } from '@crm/brand';
import { defaultPasskeyName } from '@crm/core';
import { db } from './db';
import * as pk from './model/passkeys';
import { revokeOtherSessions, revokeSession } from './model/sessions';
import { requestPasskeyContext, safeNext, SKIP_OFFER_COOKIE } from './passkey-context';
import { clientKey, signInLimiter, waitMessage } from './rate-limit';
import { createSession, currentSessionId, isHttps, requireUser } from './session';

const SKIP_OFFER_SECONDS = 90 * 24 * 60 * 60;

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

/** The challenge the browser signed, read from its client data. */
function signedChallenge(clientDataJSON: string): string | null {
  try {
    const parsed = JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString('utf8')) as {
      challenge?: unknown;
    };
    return typeof parsed.challenge === 'string' ? parsed.challenge : null;
  } catch {
    return null;
  }
}

// --- Sign in ---------------------------------------------------------------

export async function passkeyLoginOptions(): Promise<
  { ok: true; options: PublicKeyCredentialRequestOptionsJSON } | Fail
> {
  const ctx = await requestPasskeyContext();
  if (!ctx.supported) return fail(ctx.reason);
  // No allowCredentials: the browser offers whichever passkey it has for this
  // host, so nobody types an email first.
  const options = await generateAuthenticationOptions({
    rpID: ctx.rpId,
    userVerification: 'required',
  });
  pk.saveChallenge(db(), {
    challenge: options.challenge,
    purpose: 'login',
    userId: null,
    rpId: ctx.rpId,
    origin: ctx.origins[0]!,
  });
  return { ok: true, options };
}

export async function passkeyLogin(
  response: AuthenticationResponseJSON,
  remember: boolean,
): Promise<{ ok: true } | (Fail & { unknownCredential?: { id: string; rpId: string } })> {
  const ctx = await requestPasskeyContext();
  if (!ctx.supported) return fail(ctx.reason);

  const client = clientKey(await headers());
  const wait = signInLimiter.retryAfter(client);
  if (wait > 0) return fail(waitMessage(wait));

  const challenge = signedChallenge(response?.response?.clientDataJSON ?? '');
  const ch = challenge ? pk.takeChallenge(db(), challenge, 'login') : null;
  if (!ch || ch.rpId !== ctx.rpId) return fail('That took too long. Try again.');

  const key = pk.findPasskey(db(), response.id);
  if (!key || key.rpId !== ctx.rpId) {
    return {
      ...fail('This passkey isn’t set up here any more. Sign in with your password.'),
      // Lets the browser hide the stale passkey (WebAuthn signal API).
      unknownCredential: { id: response.id, rpId: ctx.rpId },
    };
  }

  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: ctx.origins,
      expectedRPID: ctx.rpId,
      credential: {
        id: key.credentialId,
        publicKey: unb64(key.publicKey),
        counter: key.counter,
        transports: (key.transports ?? undefined) as never,
      },
      requireUserVerification: true,
    });
    if (!verified) {
      signInLimiter.fail(client);
      return fail('That passkey didn’t check out. Try again.');
    }
    pk.markPasskeyUsed(db(), key.id, {
      counter: authenticationInfo.newCounter,
      backedUp: authenticationInfo.credentialBackedUp,
    });
  } catch (e) {
    console.warn('[passkeys] sign-in failed:', (e as Error).message);
    signInLimiter.fail(client);
    return fail('That passkey didn’t check out. Try again.');
  }

  signInLimiter.succeed(client);
  await createSession(key.userId, { remember, method: 'passkey' });
  return { ok: true };
}

// --- Add a passkey ---------------------------------------------------------

export async function passkeyRegisterOptions(): Promise<
  { ok: true; options: PublicKeyCredentialCreationOptionsJSON } | Fail
> {
  const user = await requireUser();
  const ctx = await requestPasskeyContext();
  if (!ctx.supported) return fail(ctx.reason);

  const existing = pk.listPasskeys(db(), user.id, ctx.rpId);
  const options = await generateRegistrationOptions({
    rpName: BRAND.name,
    rpID: ctx.rpId,
    userName: user.email,
    userDisplayName: user.name ?? user.email,
    userID: new TextEncoder().encode(user.id),
    attestationType: 'none',
    // Don't make a second passkey in a password manager that already has one here.
    excludeCredentials: existing.map((k) => ({
      id: k.credentialId,
      transports: k.transports ?? undefined,
    })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  pk.saveChallenge(db(), {
    challenge: options.challenge,
    purpose: 'register',
    userId: user.id,
    rpId: ctx.rpId,
    origin: ctx.origins[0]!,
  });
  return { ok: true, options };
}

export async function passkeyRegister(
  response: RegistrationResponseJSON,
): Promise<{ ok: true; name: string } | Fail> {
  const user = await requireUser();
  const ctx = await requestPasskeyContext();
  if (!ctx.supported) return fail(ctx.reason);

  const challenge = signedChallenge(response?.response?.clientDataJSON ?? '');
  const ch = challenge ? pk.takeChallenge(db(), challenge, 'register') : null;
  if (!ch || ch.userId !== user.id || ch.rpId !== ctx.rpId) {
    return fail('That took too long. Try again.');
  }

  try {
    const { verified, registrationInfo } = await verifyRegistrationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: ctx.origins,
      expectedRPID: ctx.rpId,
      requireUserVerification: true,
    });
    if (!verified) return fail('The passkey couldn’t be saved. Try again.');
    const { credential, aaguid, credentialBackedUp } = registrationInfo;
    const ua = (await headers()).get('user-agent');
    const name = defaultPasskeyName(aaguid, ua);
    pk.addPasskey(db(), {
      userId: user.id,
      credentialId: credential.id,
      publicKey: b64(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? null,
      rpId: ctx.rpId,
      aaguid,
      backedUp: credentialBackedUp,
      name,
    });
    revalidatePath('/settings/sign-in');
    return { ok: true, name };
  } catch (e) {
    console.warn('[passkeys] registration failed:', (e as Error).message);
    return fail('The passkey couldn’t be saved. Try again.');
  }
}

// --- Manage ----------------------------------------------------------------

export async function renamePasskeyAction(form: FormData): Promise<void> {
  const user = await requireUser();
  pk.renamePasskey(db(), user.id, String(form.get('id') ?? ''), String(form.get('name') ?? ''));
  revalidatePath('/settings/sign-in');
}

export async function deletePasskeyAction(form: FormData): Promise<void> {
  const user = await requireUser();
  pk.deletePasskey(db(), user.id, String(form.get('id') ?? ''));
  revalidatePath('/settings/sign-in');
}

export async function signOutDeviceAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(form.get('id') ?? '');
  revokeSession(db(), user.id, id);
  if (id === (await currentSessionId())) redirect('/login');
  revalidatePath('/settings/sign-in');
}

export async function signOutOtherDevicesAction(): Promise<void> {
  const user = await requireUser();
  const keep = await currentSessionId();
  if (keep) revokeOtherSessions(db(), user.id, keep);
  revalidatePath('/settings/sign-in');
}

/** "Not now" on the Face ID / Touch ID offer: don't ask on this browser for 90 days. */
export async function skipPasskeyOffer(next: string): Promise<void> {
  (await cookies()).set(SKIP_OFFER_COOKIE, '1', {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttps(),
    path: '/',
    maxAge: SKIP_OFFER_SECONDS,
  });
  redirect(safeNext(next));
}
