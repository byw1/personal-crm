'use client';

import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ActionState } from '@/server/actions';
import {
  backupNowAction,
  checkUpdatesAction,
  enableTailscaleAction,
  restartAction,
  restoreBackupAction,
  saveBackupSettingsAction,
  setBackupPassphraseAction,
  startUpdateAction,
} from '@/server/ops/actions';
import { ErrorText, SubmitButton } from './forms';
import { buttonClass, inputClass, Label, linkButtonClass, quietButtonClass } from './ui';

/** The forms on the Settings pages. */

function Saved({ state, text = 'Saved.' }: { state: ActionState; text?: string }) {
  return state?.ok ? (
    <p className="text-sm text-emerald-700 dark:text-emerald-400">{text}</p>
  ) : null;
}

/** A one-button form around a no-argument action. */
function ActionButton({
  action,
  children,
  pendingText,
  doneText,
  quiet = true,
}: {
  action: () => Promise<ActionState>;
  children: React.ReactNode;
  pendingText: string;
  doneText?: string;
  quiet?: boolean;
}) {
  const [state, run] = useActionState(async () => action(), undefined);
  return (
    <form action={run} className="space-y-2">
      <SubmitButton quiet={quiet} pendingText={pendingText}>
        {children}
      </SubmitButton>
      <ErrorText state={state} />
      {doneText ? <Saved state={state} text={doneText} /> : null}
    </form>
  );
}

export function BackupSettingsForm({
  dir,
  defaultDir,
  keep,
  hour,
  enabled,
  suggestions,
}: {
  dir: string | null;
  defaultDir: string;
  keep: number;
  hour: number;
  enabled: boolean;
  suggestions: { label: string; path: string }[];
}) {
  const [state, run] = useActionState(saveBackupSettingsAction, undefined);
  const [value, setValue] = useState(state?.values?.dir ?? dir ?? '');
  return (
    <form action={run} className="space-y-4">
      <Label
        text="Backup folder"
        hint={`Leave empty for ${defaultDir}. An external drive or iCloud Drive keeps a copy off this disk.`}
      >
        <input
          name="dir"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={defaultDir}
          className={inputClass}
          spellCheck={false}
        />
      </Label>
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap gap-2 text-xs">
          {suggestions.map((s) => (
            <button
              key={s.path}
              type="button"
              onClick={() => setValue(s.path)}
              className="rounded-full border border-neutral-300 px-2.5 py-1 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
              title={s.path}
            >
              {s.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-4">
        <Label text="Keep" hint="Nightly backups; older ones are deleted.">
          <input
            name="keep"
            type="number"
            min={1}
            max={365}
            defaultValue={state?.values?.keep ?? keep}
            className={inputClass}
          />
        </Label>
        <Label text="Run after" hint="Local time. A Mac that slept catches up when it wakes.">
          <select name="hour" defaultValue={state?.values?.hour ?? hour} className={inputClass}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {`${String(h).padStart(2, '0')}:00`}
              </option>
            ))}
          </select>
        </Label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={enabled} />
        Back up every night
      </label>
      <div className="flex items-center gap-3">
        <SubmitButton>Save</SubmitButton>
        <Saved state={state} />
      </div>
      <ErrorText state={state} />
    </form>
  );
}

export function BackupNowButton() {
  return (
    <ActionButton action={backupNowAction} pendingText="Backing up…" doneText="Backed up.">
      Back up now
    </ActionButton>
  );
}

/**
 * Turn passphrase encryption on, change the passphrase, or turn it off. The
 * passphrase itself is never stored; losing it means another Mac can't open
 * these backups (this one still can).
 */
export function BackupEncryptionForm({ enabled }: { enabled: boolean }) {
  const [state, run] = useActionState(setBackupPassphraseAction, undefined);
  return (
    <form action={run} className="space-y-3">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {enabled
          ? 'New backups are locked with your passphrase. This Mac opens them on its own; anywhere else needs the passphrase. Keep it in your password manager.'
          : 'Lock backups with a passphrase, so a backup on an external drive or in iCloud Drive is useless to anyone who finds it. Your data on this Mac isn’t changed.'}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label text={enabled ? 'New passphrase' : 'Passphrase'} hint="At least 12 characters.">
          <input
            name="passphrase"
            type="password"
            autoComplete="new-password"
            minLength={12}
            className={inputClass}
          />
        </Label>
        <Label text="Type it again">
          <input
            name="confirm"
            type="password"
            autoComplete="new-password"
            minLength={12}
            className={inputClass}
          />
        </Label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton name="intent" value="set">
          {enabled ? 'Change passphrase' : 'Encrypt backups'}
        </SubmitButton>
        {enabled ? (
          <SubmitButton name="intent" value="off" quiet formNoValidate>
            Turn off
          </SubmitButton>
        ) : null}
        <Saved state={state} text="Saved. The next backup uses it." />
      </div>
      <ErrorText state={state} />
    </form>
  );
}

export function RestoreButton({
  name,
  label,
  encrypted = false,
}: {
  name: string;
  label: string;
  encrypted?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionState(restoreBackupAction, undefined);
  if (!open) {
    return (
      <button type="button" className={linkButtonClass} onClick={() => setOpen(true)}>
        Restore
      </button>
    );
  }
  return (
    <form
      action={run}
      className="mt-2 w-full space-y-2 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-950/40"
    >
      <input type="hidden" name="name" value={name} />
      <p>
        Replace everything with the backup from <strong>{label}</strong>? Your data as it is now is
        backed up first, so you can undo this from the same list.
      </p>
      {encrypted && state?.error && /passphrase/i.test(state.error) ? (
        <Label text="Backup passphrase">
          <input
            name="passphrase"
            type="password"
            autoComplete="current-password"
            autoFocus
            className={inputClass}
          />
        </Label>
      ) : null}
      <div className="flex gap-2">
        <SubmitButton pendingText="Restoring…">Restore this backup</SubmitButton>
        <button type="button" className={quietButtonClass} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <ErrorText state={state} />
    </form>
  );
}

export function TailscaleButton() {
  return (
    <ActionButton action={enableTailscaleAction} pendingText="Turning on…" quiet={false}>
      Turn on https with Tailscale
    </ActionButton>
  );
}

export function CheckUpdatesButton() {
  return (
    <ActionButton action={checkUpdatesAction} pendingText="Checking…">
      Check now
    </ActionButton>
  );
}

export function RestartButton() {
  return (
    <ActionButton
      action={restartAction}
      pendingText="Restarting…"
      doneText="Restarting. Reload in a few seconds."
    >
      Restart the CRM
    </ActionButton>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={linkButtonClass}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

interface UpdateStatusView {
  state: 'running' | 'done' | 'rolled-back' | 'failed';
  step: string;
  error?: string;
  logTail?: string;
}

/**
 * The Update button, then live progress. The server goes away while the new
 * version starts, so this keeps polling through the gap and reloads once the
 * update has finished either way.
 */
export function UpdateButton({
  target,
  running,
  app = false,
}: {
  target: string;
  running: boolean;
  app?: boolean;
}) {
  const [state, run] = useActionState(startUpdateAction, undefined);
  const started = running || !!state?.ok;
  return started ? (
    <UpdateProgress />
  ) : (
    <form action={run} className="space-y-2">
      <SubmitButton pendingText="Starting…">Update to {target}</SubmitButton>
      <p className="text-xs text-neutral-500">
        {app
          ? 'The Mac app downloads the new version, checks its signature and restarts into it. If it doesn’t start cleanly, the old app and your data are put back on their own.'
          : 'The new version is built next to this one, then swapped in. If it doesn’t start cleanly, the old version and your data are put back on their own.'}
      </p>
      <ErrorText state={state} />
    </form>
  );
}

function UpdateProgress() {
  const router = useRouter();
  const [status, setStatus] = useState<UpdateStatusView | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const res = await fetch('/api/settings/update-status', { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const s = (await res.json()) as UpdateStatusView | null;
        setOffline(false);
        setStatus(s);
        if (s && s.state !== 'running') {
          router.refresh();
          return;
        }
      } catch {
        setOffline(true);
      }
      if (!stop) setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      stop = true;
    };
  }, [router]);

  const finished = status && status.state !== 'running';
  return (
    <div className="space-y-2 text-sm" aria-live="polite">
      {!finished ? (
        <p className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
          {offline ? 'Restarting with the new version…' : (status?.step ?? 'Starting…')}
        </p>
      ) : (
        <p
          className={
            status.state === 'done'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-red-600 dark:text-red-400'
          }
        >
          {status.step}
          {status.error ? `. ${status.error}` : ''}
        </p>
      )}
      {finished && status.state !== 'done' ? (
        <button type="button" className={buttonClass} onClick={() => location.reload()}>
          Reload
        </button>
      ) : null}
    </div>
  );
}
