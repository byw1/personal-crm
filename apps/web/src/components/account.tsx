'use client';

import { useActionState, useEffect, useState, useTransition } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import {
  changePassword,
  emailRecoveryCode,
  makeRecoveryCodes,
  recoverAccount,
} from '@/server/account-actions';
import { changePasswordWithPasskey, passkeyLoginOptions } from '@/server/passkey-actions';
import { Field } from './auth-card';
import { MIN_PASSWORD_LENGTH_UI } from './constants';
import { passkeyCancelled, unlockName, useWebAuthn } from './passkeys';
import { buttonClass, linkButtonClass, quietButtonClass } from './ui';

function Problem({ text }: { text?: string | null }) {
  return text ? (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {text}
    </p>
  ) : null;
}

const NEW_HINT = `At least ${MIN_PASSWORD_LENGTH_UI} characters. Your other devices will be signed out.`;

/**
 * Change the password: with the current one, or, when it's forgotten but this
 * device has a passkey, by confirming with that.
 */
export function ChangePasswordForm({ hasPasskey }: { hasPasskey: boolean }) {
  const [state, action, pending] = useActionState(changePassword, undefined);
  const [withPasskey, setWithPasskey] = useState(false);
  const [passkey, setPasskey] = useState<{ error?: string; saved?: boolean }>({});
  const [busy, start] = useTransition();
  const [label, setLabel] = useState('your passkey');
  const usable = useWebAuthn();
  useEffect(() => {
    const name = unlockName();
    setLabel(name === 'a passkey' ? 'your passkey' : name);
  }, []);

  const saved = withPasskey ? passkey.saved : state?.saved;

  function confirm(form: FormData) {
    const password = String(form.get('password') ?? '');
    start(async () => {
      setPasskey({});
      try {
        const opts = await passkeyLoginOptions();
        if (!opts.ok) return setPasskey({ error: opts.error });
        const response = await startAuthentication({ optionsJSON: opts.options });
        const res = await changePasswordWithPasskey(response, password);
        setPasskey(res.ok ? { saved: true } : { error: res.error });
      } catch (e) {
        if (!passkeyCancelled(e)) setPasskey({ error: 'That didn’t work. Try again.' });
      }
    });
  }

  return (
    <form
      action={withPasskey ? confirm : action}
      className="max-w-sm space-y-4"
      aria-label="Change password"
    >
      {withPasskey ? null : (
        <Field
          label="Current password"
          name="current"
          type="password"
          autoComplete="current-password"
        />
      )}
      <Field
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        hint={NEW_HINT}
      />
      <Problem text={withPasskey ? passkey.error : state?.error} />
      {saved ? (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Password changed. Your other devices were signed out.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button className={buttonClass} disabled={pending || busy}>
          {pending || busy ? 'Saving…' : withPasskey ? `Confirm with ${label}` : 'Change password'}
        </button>
        {hasPasskey && usable ? (
          <button
            type="button"
            className={linkButtonClass}
            onClick={() => setWithPasskey((v) => !v)}
          >
            {withPasskey ? 'Use my current password' : `Forgot it? Use ${label}`}
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** Make, show, copy and save the ten recovery codes. */
export function RecoveryCodes({ left, madeOn }: { left: number; madeOn: string | null }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, start] = useTransition();
  const make = () =>
    start(async () => {
      setCodes(await makeRecoveryCodes());
      setCopied(false);
    });

  if (codes) {
    const text = `Recovery codes for ${window.location.host}\nEach works once, on “Forgot your password?”.\n\n${codes.join('\n')}\n`;
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium">
          Save these now, away from this device. They won’t be shown again.
        </p>
        <ul
          aria-label="Recovery codes"
          className="grid gap-x-6 gap-y-1 rounded-lg bg-neutral-100 p-3 font-mono text-sm sm:grid-cols-2 dark:bg-neutral-900"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <a
            className={buttonClass}
            download="crm-recovery-codes.txt"
            href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}
          >
            Download
          </a>
          <button
            type="button"
            className={quietButtonClass}
            onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className={linkButtonClass} onClick={() => setCodes(null)}>
            I’ve saved them
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={buttonClass} disabled={busy} onClick={make}>
        {busy ? 'Making…' : madeOn ? 'Make new codes' : 'Make recovery codes'}
      </button>
      <span className="text-sm text-neutral-500">
        {madeOn
          ? `${left} of 10 left, made ${madeOn}. New ones replace them.`
          : 'You don’t have any yet.'}
      </span>
    </div>
  );
}

/** "Forgot your password?": a code and a new password. */
export function RecoverForm({ canEmail }: { canEmail: boolean }) {
  const [state, action, pending] = useActionState(recoverAccount, undefined);
  const [sent, setSent] = useState<{ ok: boolean; message: string } | null>(null);
  const [sending, start] = useTransition();
  const [fromLink, setFromLink] = useState('');
  // The Mac app opens this page with its code after the #, which browsers
  // never send to a server.
  useEffect(() => {
    const code = new URLSearchParams(window.location.hash.slice(1)).get('code');
    if (!code) return;
    setFromLink(code);
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const code = state?.values?.code ?? fromLink;

  return (
    <div className="space-y-5">
      {canEmail && !fromLink ? (
        <div className="space-y-2">
          <button
            type="button"
            className={`${quietButtonClass} w-full`}
            disabled={sending}
            onClick={() => start(async () => setSent(await emailRecoveryCode()))}
          >
            {sending ? 'Sending…' : 'Email me a code'}
          </button>
          {sent ? (
            <p
              role="status"
              className={`text-sm ${sent.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}
            >
              {sent.message}
            </p>
          ) : null}
        </div>
      ) : null}
      <form action={action} className="space-y-4" key={`${code}|${state?.error ?? ''}`}>
        <Field
          label="Code"
          name="code"
          autoComplete="one-time-code"
          defaultValue={code}
          hint="Like ABCD-EFGH-JKMN. Dashes and capitals don’t matter."
        />
        <Field
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH_UI} characters. Every device will be signed out.`}
        />
        <Problem text={state?.error} />
        <button className={`${buttonClass} w-full`} disabled={pending}>
          {pending ? 'Saving…' : 'Set new password'}
        </button>
      </form>
    </div>
  );
}
