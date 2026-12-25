'use server';

import { revalidatePath } from 'next/cache';
import type { ActionState } from './actions';
import { deleteOldAiKey } from './claude-reach';
import { db } from './db';
import { requireUser } from './session';
import { siteOrigin } from './site-origin';
import { turnOffWebAccess, turnOnWebAccess } from './ops/web-access';
import { approve, deny, OAuthError, type AuthorizeParams } from './platform/oauth';
import type { KeyScope } from './platform/keys';

/** Server actions for connecting Claude: the approval screen and Settings → Claude. */

/** Answer an app that asked to connect. Returns where to send the browser next. */
export async function answerConnectAction(
  params: AuthorizeParams,
  choice: KeyScope | 'no',
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  await requireUser();
  try {
    const url =
      choice === 'no' ? deny(db(), params) : approve(db(), params, choice, await siteOrigin());
    return { ok: true, url };
  } catch (err) {
    if (err instanceof OAuthError) return { ok: false, error: err.message };
    throw err;
  }
}

export async function setWebAccessAction(on: boolean): Promise<ActionState> {
  await requireUser();
  const error = await (on ? turnOnWebAccess() : turnOffWebAccess());
  revalidatePath('/settings/claude');
  return error ? { error } : { ok: true };
}

export async function deleteOldAiKeyAction(): Promise<void> {
  await requireUser();
  deleteOldAiKey(db());
  revalidatePath('/settings/claude');
}
