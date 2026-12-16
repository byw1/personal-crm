'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { requireUser } from './session';
import { appSecret } from './ai/runtime';
import {
  commsState,
  disconnectComms,
  saveCommsSecret,
  SECRET_PREFIX,
  type CommsState,
} from './comms/settings';

export type CommsResult = { ok: true; value: CommsState } | { ok: false; error: string };

/** Save the signing secret Comms showed when the CRM was installed there. */
export async function saveCommsSecretAction(secret: string): Promise<CommsResult> {
  await requireUser();
  const s = secret.trim();
  if (!s.startsWith(SECRET_PREFIX) || s.length < 20 || /\s/.test(s)) {
    return {
      ok: false,
      error: `That doesn’t look like a Comms signing secret. It starts with ${SECRET_PREFIX} and Comms shows it once, right after you install the app.`,
    };
  }
  const value = saveCommsSecret(db(), s, appSecret());
  revalidatePath('/settings/comms');
  return { ok: true, value };
}

export async function disconnectCommsAction(): Promise<CommsResult> {
  await requireUser();
  const value = disconnectComms(db());
  revalidatePath('/settings/comms');
  return { ok: true, value };
}

export async function loadCommsState(): Promise<CommsState> {
  await requireUser();
  return commsState(db());
}
