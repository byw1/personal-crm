'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { requestOrigin } from './origin';
import { requireUser } from './session';
import { appSecret } from './ai/runtime';
import { canRedirectTo, revoke, startSignIn } from './google/api';
import { rememberSignIn } from './google/pending';
import { googleSyncNow } from './google/runner';
import { dropGoogleSuggestions } from './google/sync';
import {
  forgetGoogle,
  googleClient,
  GoogleError,
  googleState,
  refreshToken,
  saveGoogleClient,
  saveGoogleOptions,
} from './google/settings';

/** Settings → Google Contacts. */

export type GoogleResult = { ok: boolean; message: string };

const refresh = () => {
  for (const p of ['/settings/google', '/suggestions', '/people', '/']) revalidatePath(p);
};

const failed = (err: unknown): { ok: false; message: string } => {
  if (err instanceof GoogleError) return { ok: false, message: err.message };
  throw err;
};

/** Save the client (when typed) and give back Google's sign-in page to go to. */
export async function connectGoogleAction(input: {
  clientId: string;
  clientSecret?: string;
}): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  await requireUser();
  try {
    const d = db();
    const origin = await requestOrigin();
    if (!canRedirectTo(origin))
      throw new GoogleError('Google won’t send you back to this address. See step 3.');
    saveGoogleClient(d, input, appSecret());
    const client = googleClient(d, appSecret());
    if (!client) throw new GoogleError('Paste the client secret again.');
    const redirectUri = `${origin}/api/google/callback`;
    const s = startSignIn(client.clientId, redirectUri);
    rememberSignIn(s.state, { verifier: s.verifier, redirectUri });
    return { ok: true, url: s.url };
  } catch (err) {
    return failed(err);
  }
}

/** Read Google Contacts now. Waits up to 25 seconds, then lets it finish by itself. */
export async function syncGoogleNowAction(): Promise<GoogleResult> {
  await requireUser();
  if (!googleState(db()).connected) return { ok: false, message: 'Connect Google first.' };
  const run = googleSyncNow();
  const r = await Promise.race([
    run,
    new Promise<null>((done) => setTimeout(() => done(null), 25_000)),
  ]);
  refresh();
  if (!r) return { ok: true, message: 'Still reading. Refresh this page in a minute.' };
  if (!r.ok) return { ok: false, message: r.error ?? 'The sync failed.' };
  const parts = [
    r.added && `${r.added} added`,
    r.filled && `${r.filled} filled in`,
    r.pending && `${r.pending} waiting on Suggestions`,
  ].filter(Boolean);
  return { ok: true, message: `Done: ${parts.length ? parts.join(', ') : 'nothing new'}.` };
}

export async function saveGoogleOptionsAction(input: {
  newPeople: string;
  autoFill: boolean;
  label: string | null;
}): Promise<GoogleResult> {
  await requireUser();
  try {
    saveGoogleOptions(db(), input);
  } catch (err) {
    return failed(err);
  }
  const r = await syncGoogleNowAction();
  return r.ok ? { ok: true, message: `Saved. ${r.message}` } : r;
}

export async function disconnectGoogleAction(): Promise<GoogleResult> {
  await requireUser();
  const d = db();
  const token = refreshToken(d, appSecret());
  forgetGoogle(d);
  dropGoogleSuggestions(d);
  if (token) await revoke(token);
  refresh();
  return { ok: true, message: 'Disconnected. Everyone already here stays.' };
}
