'use server';

import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  MIN_PASSPHRASE_LENGTH,
  backupConfig,
  backupDir,
  checkBackupDir,
  setBackupPassphrase,
  eq,
  getDb,
  restoreFromBackup,
  saveBackupConfig,
  users,
} from '@crm/db';
import type { ActionState } from '@/server/actions';
import { createSession, requireUser } from '@/server/session';
import { enableTailscaleServe } from './access';
import { runJob, withJobsStopped } from '../jobs/host';
import { allBackups } from './backup-files';
import { exclusive } from './backup-runner';
import { runMode, runPaths } from './runtime';
import { canUpdateInPlace, checkForUpdate, startUpdate } from './updates';
import { listVersions, switchVersion } from './versions';

/** Server actions for Settings: backups, restore, access, updates. */

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function expand(p: string): string {
  const e = p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;
  return isAbsolute(e) ? e : resolve(e);
}

export async function saveBackupSettingsAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireUser();
  const raw = str(form, 'dir');
  const keep = Number.parseInt(str(form, 'keep'), 10);
  const hour = Number.parseInt(str(form, 'hour'), 10);
  const rawSecond = str(form, 'secondDir');
  const values = {
    dir: raw,
    secondDir: rawSecond,
    keep: str(form, 'keep'),
    hour: str(form, 'hour'),
  };
  if (!Number.isInteger(keep) || keep < 1 || keep > 365) {
    return { error: 'Keep between 1 and 365 backups.', values };
  }
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return { error: 'Pick an hour from 0 to 23.', values };
  }
  const dir = raw ? expand(raw) : null;
  const problem = checkBackupDir(dir ?? backupDir());
  if (problem) return { error: problem, values };
  const secondDir = rawSecond ? expand(rawSecond) : null;
  if (secondDir) {
    if (secondDir === (dir ?? backupDir())) {
      return { error: 'The second folder has to be a different one.', values };
    }
    const secondProblem = checkBackupDir(secondDir);
    if (secondProblem) return { error: `Second folder: ${secondProblem}`, values };
  }
  saveBackupConfig(getDb(), {
    dir: dir && dir !== backupDir() ? dir : null,
    secondDir,
    keep,
    hour,
    enabled: form.get('enabled') === 'on',
  });
  revalidatePath('/settings', 'layout');
  return { ok: true };
}

export async function setBackupPassphraseAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireUser();
  if (form.get('intent') === 'off') {
    setBackupPassphrase(getDb(), null);
    revalidatePath('/settings/backups');
    return { ok: true };
  }
  const passphrase = String(form.get('passphrase') ?? '');
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return { error: `Use at least ${MIN_PASSPHRASE_LENGTH} characters.` };
  }
  if (passphrase !== String(form.get('confirm') ?? '')) {
    return { error: 'The two passphrases don’t match.' };
  }
  setBackupPassphrase(getDb(), passphrase);
  revalidatePath('/settings/backups');
  return { ok: true };
}

export async function backupNowAction(): Promise<ActionState> {
  await requireUser();
  const run = await runJob('backup');
  revalidatePath('/settings', 'layout');
  if (run.second && !run.second.ok) {
    return { error: `Backed up, but the second copy failed: ${run.second.error}` };
  }
  return run.ok ? { ok: true } : { error: run.error ?? 'The backup failed.' };
}

/** Restore the newest backup in each folder somewhere harmless, to see that it works. */
export async function testBackupsAction(): Promise<ActionState> {
  await requireUser();
  const check = await runJob('backupCheck');
  revalidatePath('/settings', 'layout');
  const failed = check.places.find((p) => !p.ok);
  return failed ? { error: failed.error } : { ok: true };
}

export async function restoreBackupAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  const name = str(form, 'name');
  // Only files from the backup lists on this page, never a typed path.
  const found = allBackups(backupConfig(getDb())).find((b) => b.name === name);
  if (!found) return { error: 'That backup isn’t there any more.' };
  try {
    const passphrase = String(form.get('passphrase') ?? '') || undefined;
    await exclusive(() => withJobsStopped(() => restoreFromBackup(found.file, { passphrase })));
  } catch (err) {
    // A BackupPassphraseError's message asks for the passphrase; the form then shows a field.
    return { error: (err as Error).message };
  }
  // The restored data has its own sign-ins; keep this browser signed in.
  const still = getDb().select({ id: users.id }).from(users).where(eq(users.id, user.id)).get();
  if (!still) redirect('/login');
  await createSession(user.id);
  revalidatePath('/', 'layout');
  redirect(`/settings/backups?restored=${encodeURIComponent(found.name)}`);
}

export async function enableTailscaleAction(): Promise<ActionState> {
  await requireUser();
  const error = await enableTailscaleServe();
  revalidatePath('/settings');
  return error ? { error } : { ok: true };
}

export async function checkUpdatesAction(): Promise<ActionState> {
  await requireUser();
  const [r] = await Promise.all([checkForUpdate(true), listVersions(true)]);
  revalidatePath('/settings/updates');
  return r.error ? { error: `Couldn’t check: ${r.error}` } : { ok: true };
}

export async function startUpdateAction(): Promise<ActionState> {
  await requireUser();
  const can = canUpdateInPlace();
  if (!can.ok) return { error: can.reason ?? 'Can’t update from here.' };
  const check = await checkForUpdate(true);
  if (check.error) return { error: `Couldn’t check for updates: ${check.error}` };
  if (!check.available || !check.latest) return { error: 'You’re already on the latest version.' };
  startUpdate(check.latest);
  return { ok: true };
}

export type SwitchState =
  { error: string } | { ok: true; started: boolean; steps: string | null } | undefined;

/** Move to any released version, newer or older. */
export async function switchVersionAction(
  _prev: SwitchState,
  form: FormData,
): Promise<SwitchState> {
  await requireUser();
  const result = await switchVersion(String(form.get('version') ?? ''));
  return result.ok ? result : { error: result.error };
}

export async function restartAction(): Promise<ActionState> {
  await requireUser();
  if (runMode() !== 'mac' && runMode() !== 'app') {
    return { error: 'Restart works when the CRM runs as a Mac app or service.' };
  }
  const file = runPaths().restart;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, new Date().toISOString());
  return { ok: true };
}
