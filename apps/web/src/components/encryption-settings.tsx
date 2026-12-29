'use client';

import { useActionState, useState } from 'react';
import type { ActionState } from '@/server/actions';
import {
  decryptDatabaseAction,
  encryptDatabaseAction,
  lockOlderBackupsAction,
  newRecoveryKeyAction,
  showRecoveryKeyAction,
} from '@/server/ops/encryption-actions';
import { ErrorText, SubmitButton } from './forms';
import { inputClass, Label, quietButtonClass } from './ui';

/** Settings → Backups → Encrypt this CRM. */

const textClass = 'text-sm text-neutral-600 dark:text-neutral-400';

function Password() {
  return (
    <Label text="Your password">
      <input
        name="password"
        type="password"
        autoComplete="current-password"
        required
        className={inputClass}
      />
    </Label>
  );
}

function RecoveryKey({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <p
        data-testid="recovery-key"
        className="select-all break-words rounded-lg border border-neutral-300 bg-neutral-50 p-3 font-mono text-base tracking-wide dark:border-neutral-700 dark:bg-neutral-900"
      >
        {value}
      </p>
      <button
        type="button"
        className={quietButtonClass}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          } catch {
            /* plain http: they can still select it */
          }
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/** Encryption is off: get a key, write it down, prove it, encrypt. */
export function EncryptForm({ keyGiven, older }: { keyGiven: boolean; older: number }) {
  const [start, begin] = useActionState(async () => newRecoveryKeyAction(), undefined);
  const [state, run] = useActionState(encryptDatabaseAction, undefined);
  const key = start?.values?.key;

  if (!key && !keyGiven) {
    return (
      <form action={begin} className="space-y-3">
        <p className={textClass}>
          Lock everything with a key that stays outside the data folder. Someone who copies the
          folder, or takes an old disk or backup, can’t read it. The CRM works as before, and opens
          by itself on this machine.
        </p>
        <SubmitButton pendingText="Making a key…">Set up encryption</SubmitButton>
        <ErrorText state={start} />
      </form>
    );
  }
  return (
    <form action={run} className="space-y-4">
      {key ? (
        <>
          <div className="space-y-2">
            <p className="text-sm font-medium">1. Save your recovery key</p>
            <p className={textClass}>
              Put it in your password manager, or on paper somewhere safe. You need it to open your
              data or a backup on another machine. If you lose it and this machine, nobody can get
              your data back. It isn’t one of the recovery codes for your password.
            </p>
            <RecoveryKey value={key} />
          </div>
          <input type="hidden" name="key" value={key} />
          <Label text="2. Type its last four characters" hint="To be sure you have it.">
            <input
              name="last"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={4}
              required
              className={`${inputClass} font-mono`}
            />
          </Label>
        </>
      ) : (
        <p className={textClass}>
          <code>CRM_DATABASE_KEY</code> is set, so your data can be encrypted with it. Keep a copy
          of that key somewhere other than this server.
        </p>
      )}
      <Password />
      {older > 0 ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="older" defaultChecked className="mt-1" />
          <span>
            Lock the {older} unencrypted {older === 1 ? 'backup' : 'backups'} you already have too
          </span>
        </label>
      ) : null}
      <SubmitButton pendingText="Encrypting…">Encrypt my data</SubmitButton>
      <ErrorText state={state} />
    </form>
  );
}

/** In Docker the key can't live in the container, so it goes in .env first. */
export function DockerSteps() {
  // Made once and kept: a page refresh must not swap the key someone is copying.
  const [start, begin] = useActionState(async () => newRecoveryKeyAction(), undefined);
  const key = start?.values?.key;
  if (!key) {
    return (
      <form action={begin} className="space-y-3">
        <p className={textClass}>
          Lock everything with a key that stays outside the data folder, so someone who copies the
          folder can’t read it.
        </p>
        <SubmitButton pendingText="Making a key…">Set up encryption</SubmitButton>
        <ErrorText state={start} />
      </form>
    );
  }
  return (
    <div className="space-y-3 text-sm">
      <p>1. Save this key in your password manager. Without it, nobody can get your data back.</p>
      <RecoveryKey value={key} />
      <p>2. Add this line to the .env file next to docker-compose.yml:</p>
      <pre
        tabIndex={0}
        className="overflow-x-auto rounded-lg bg-neutral-100 p-3 text-xs dark:bg-neutral-900"
      >
        CRM_DATABASE_KEY={key}
      </pre>
      <p>
        3. Run <code>docker compose up -d</code>, then come back here to turn encryption on.
      </p>
    </div>
  );
}

/** Encryption is on: show the key, lock leftovers, or turn it off. */
export function EncryptedPanel({ older }: { older: number }) {
  const [open, setOpen] = useState<'show' | 'off' | null>(null);
  const [shown, show] = useActionState(showRecoveryKeyAction, undefined);
  const [off, turnOff] = useActionState(decryptDatabaseAction, undefined);
  const [locked, lock] = useActionState<ActionState>(
    async () => lockOlderBackupsAction(),
    undefined,
  );
  const toggle = (what: 'show' | 'off') => setOpen(open === what ? null : what);
  return (
    <div className="space-y-4">
      {older > 0 ? (
        <form action={lock} className="space-y-2">
          <p className={textClass}>
            {older} older {older === 1 ? 'backup isn’t' : 'backups aren’t'} encrypted.
          </p>
          <SubmitButton quiet pendingText="Locking…">
            Lock {older === 1 ? 'it' : 'them'} too
          </SubmitButton>
          <ErrorText state={locked} />
        </form>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={quietButtonClass}
          aria-expanded={open === 'show'}
          onClick={() => toggle('show')}
        >
          Show recovery key
        </button>
        <button
          type="button"
          className={quietButtonClass}
          aria-expanded={open === 'off'}
          onClick={() => toggle('off')}
        >
          Turn off
        </button>
      </div>
      {open === 'show' ? (
        shown?.values?.key ? (
          <RecoveryKey value={shown.values.key} />
        ) : (
          <form action={show} className="space-y-3">
            <Password />
            <SubmitButton pendingText="Checking…">Show it</SubmitButton>
            <ErrorText state={shown} />
          </form>
        )
      ) : null}
      {open === 'off' ? (
        <form action={turnOff} className="space-y-3">
          <p className={textClass}>
            Your data becomes readable to anyone who copies the data folder. Backups you already
            have stay locked, so keep your recovery key.
          </p>
          <Password />
          <SubmitButton pendingText="Turning off…">Turn off encryption</SubmitButton>
          <ErrorText state={off} />
        </form>
      ) : null}
    </div>
  );
}
