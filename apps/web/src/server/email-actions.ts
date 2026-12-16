'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { requireUser } from './session';
import { rememberUndo, type UndoResult } from './undo';
import { appSecret } from './ai/runtime';
import {
  disconnectEmail,
  EmailSettingsError,
  getEmailSettings,
  readPassword,
  saveEmailSettings,
  type EmailSettings,
  type EmailSettingsInput,
} from './email/settings';
import { testConnection } from './email/imap';
import { emailSyncNow } from './email/runner';
import { setEmailHandled } from './model/email';

/** Settings → Email, and "No reply needed" on unanswered emails. */

export type EmailResult =
  { ok: true; value: EmailSettings; message: string } | { ok: false; error: string };

const refresh = () => {
  for (const p of ['/settings/email', '/email', '/', '/suggestions']) revalidatePath(p);
};

/**
 * Save the mailbox and, when it's switched on, sign in to check it before
 * turning it on. A failed sign-in keeps what you typed (minus "on") and says
 * why. A good one starts the first read in the background.
 */
export async function saveEmailSettingsAction(input: EmailSettingsInput): Promise<EmailResult> {
  await requireUser();
  const d = db();
  const secret = appSecret();
  const wantOn = input.enabled === true;
  let saved: EmailSettings;
  try {
    saved = saveEmailSettings(d, { ...input, enabled: false }, secret);
  } catch (err) {
    if (err instanceof EmailSettingsError) return { ok: false, error: err.message };
    throw err;
  }
  if (!wantOn) {
    refresh();
    return { ok: true, value: saved, message: 'Saved. Email is off.' };
  }
  const password = readPassword(d, secret);
  if (!saved.user || !password)
    return { ok: false, error: 'Enter your email address and an app password.' };
  if (!saved.host) return { ok: false, error: 'Enter your IMAP server.' };
  const test = await testConnection({
    host: saved.host,
    port: saved.port,
    user: saved.user,
    password,
  });
  if (!test.ok) {
    refresh();
    return { ok: false, error: test.error };
  }
  const value = saveEmailSettings(d, { enabled: true }, secret);
  void emailSyncNow().then(() => refresh());
  refresh();
  return {
    ok: true,
    value,
    message:
      'Connected. Reading your recent email now; this can take a few minutes the first time.',
  };
}

/** Read new email now. Waits up to 20 seconds, then lets it finish in the background. */
export async function syncEmailNowAction(): Promise<{ ok: boolean; message: string }> {
  await requireUser();
  if (!getEmailSettings(db()).enabled) return { ok: false, message: 'Connect your email first.' };
  const run = emailSyncNow();
  const done = await Promise.race([
    run,
    new Promise<'slow'>((r) => setTimeout(() => r('slow'), 20_000)),
  ]);
  refresh();
  if (done === 'slow') {
    void run.then(() => refresh());
    return { ok: true, message: 'Still reading. Refresh this page in a minute to see the result.' };
  }
  if (!done) return { ok: false, message: 'Email isn’t connected.' };
  if (!done.ok) return { ok: false, message: done.error ?? 'The sync failed.' };
  return {
    ok: true,
    message: done.stored
      ? `Done: ${done.stored} new email${done.stored === 1 ? '' : 's'} with people here${
          done.jobChanges
            ? `, ${done.jobChanges} possible job change${done.jobChanges === 1 ? '' : 's'}`
            : ''
        }.`
      : 'Done. Nothing new with people here.',
  };
}

export async function disconnectEmailAction(): Promise<EmailResult> {
  await requireUser();
  disconnectEmail(db());
  refresh();
  return {
    ok: true,
    value: getEmailSettings(db()),
    message: 'Disconnected. The password is gone; emails already logged stay.',
  };
}

export async function markEmailHandledAction(id: string, personId?: string): Promise<UndoResult> {
  await requireUser();
  setEmailHandled(db(), id, true);
  refresh();
  if (personId) revalidatePath(`/people/${personId}`);
  const paths = ['/email', '/', ...(personId ? [`/people/${personId}`] : [])];
  return {
    message: 'Marked as no reply needed.',
    undo: rememberUndo(() => setEmailHandled(db(), id, false), paths),
  };
}
