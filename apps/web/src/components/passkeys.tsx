'use client';

import { useEffect, useState } from 'react';
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  platformAuthenticatorIsAvailable,
  sendSignal,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';
import {
  passkeyLogin,
  passkeyLoginOptions,
  passkeyRegister,
  passkeyRegisterOptions,
} from '@/server/passkey-actions';
import { PASSKEYS_NEED_HTTPS } from '@crm/core/shared';

/** What to call the built-in unlock on this device. */
export function unlockName(): string {
  if (typeof navigator === 'undefined') return 'a passkey';
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return 'Face ID';
  if (/Macintosh/.test(ua)) {
    // iPadOS asks for the desktop site and says "Macintosh"; it has a touch screen.
    return navigator.maxTouchPoints > 1 ? 'Face ID' : 'Touch ID';
  }
  return 'a passkey';
}

/** Cancelling the system sheet is not an error worth showing. */
export const passkeyCancelled = (e: unknown) =>
  (e instanceof WebAuthnError && e.code === 'ERROR_CEREMONY_ABORTED') ||
  (e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError')) ||
  (e instanceof WebAuthnError && (e.cause as Error | undefined)?.name === 'NotAllowedError');

/**
 * Can this page use passkeys? Needs WebAuthn and a secure context (https or
 * localhost). `null` until checked after mount.
 */
export function useWebAuthn(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => setOk(window.isSecureContext && browserSupportsWebAuthn()), []);
  return ok;
}

async function finishLogin(
  attempt: Promise<Awaited<ReturnType<typeof startAuthentication>>>,
  remember: () => boolean,
  next: string,
): Promise<string | null> {
  const response = await attempt;
  const result = await passkeyLogin(response, remember());
  if (result.ok) {
    window.location.assign(next);
    return null;
  }
  if ('unknownCredential' in result && result.unknownCredential) {
    // Ask the password manager to forget a passkey this CRM no longer has.
    sendSignal({
      signalName: 'unknownCredential',
      rpID: result.unknownCredential.rpId,
      credentialID: result.unknownCredential.id,
    }).catch(() => {});
  }
  return result.error;
}

/**
 * "Sign in with Face ID" on the sign-in screen, plus passkey autofill: on
 * iPhone and Mac the keyboard / email field offers the saved passkey, so one
 * tap signs in without typing anything.
 */
export function PasskeySignIn({
  remember,
  next = '/',
}: {
  remember: () => boolean;
  next?: string;
}) {
  const [label, setLabel] = useState('a passkey');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLabel(unlockName());
    let live = true;
    (async () => {
      if (!(await browserSupportsWebAuthnAutofill())) return;
      const opts = await passkeyLoginOptions();
      if (!opts.ok || !live) return;
      try {
        const err = await finishLogin(
          startAuthentication({ optionsJSON: opts.options, useBrowserAutofill: true }),
          remember,
          next,
        );
        if (err && live) setError(err);
      } catch (e) {
        if (!passkeyCancelled(e) && live) console.warn('[passkeys] autofill:', e);
      }
    })();
    return () => {
      live = false;
    };
  }, [remember, next]);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const opts = await passkeyLoginOptions();
      if (!opts.ok) return setError(opts.error);
      // Starting this cancels the autofill request above.
      const err = await finishLogin(
        startAuthentication({ optionsJSON: opts.options }),
        remember,
        next,
      );
      if (err) setError(err);
    } catch (e) {
      if (!passkeyCancelled(e)) setError('That didn’t work. Try again, or use your password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={signIn}
        disabled={busy}
        className="w-full rounded-md bg-neutral-900 px-3 py-2.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
      >
        {busy ? 'Waiting…' : `Sign in with ${label}`}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Make a passkey on this device. Calls `onAdded` with its name. */
export function useAddPasskey(onAdded: (name: string) => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const opts = await passkeyRegisterOptions();
      if (!opts.ok) return setError(opts.error);
      const response = await startRegistration({ optionsJSON: opts.options });
      const result = await passkeyRegister(response);
      if (!result.ok) return setError(result.error);
      onAdded(result.name);
    } catch (e) {
      if (e instanceof WebAuthnError && e.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
        setError('This device already has a passkey for this address.');
      } else if (!passkeyCancelled(e)) {
        setError('The passkey couldn’t be made. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return { add, busy, error };
}

export function AddPasskeyButton({ className }: { className: string }) {
  const [label, setLabel] = useState('a passkey');
  const [done, setDone] = useState<string | null>(null);
  const { add, busy, error } = useAddPasskey((name) => setDone(name));
  const usable = useWebAuthn();
  useEffect(() => setLabel(unlockName()), []);
  if (usable === false) {
    return (
      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        {window.isSecureContext ? 'This browser doesn’t support passkeys.' : PASSKEYS_NEED_HTTPS}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <button type="button" onClick={add} disabled={busy} className={className}>
        {busy ? 'Waiting…' : `Add ${label} on this device`}
      </button>
      {done ? <p className="text-sm text-green-700 dark:text-green-400">Added “{done}”.</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * After a password sign-in: "Use Face ID next time?" Skips itself straight
 * away on a device with no built-in unlock (it would only offer a QR code).
 */
export function PasskeyOffer({ next, notNow }: { next: string; notNow: () => Promise<void> }) {
  const [label, setLabel] = useState<string | null>(null);
  const { add, busy, error } = useAddPasskey(() => window.location.assign(next));

  useEffect(() => {
    let live = true;
    if (!window.isSecureContext) {
      window.location.replace(next);
      return;
    }
    platformAuthenticatorIsAvailable().then((ok) => {
      if (!live) return;
      if (!ok) window.location.replace(next);
      else setLabel(unlockName());
    });
    return () => {
      live = false;
    };
  }, [next]);

  if (!label) return <p className="text-sm text-neutral-500">One moment…</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Next time, sign in with {label} instead of your password. Your password keeps working.
      </p>
      <button
        type="button"
        onClick={add}
        disabled={busy}
        className="w-full rounded-md bg-neutral-900 px-3 py-2.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
      >
        {busy ? 'Waiting…' : `Use ${label}`}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <form action={notNow}>
        <button className="w-full text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
          Not now
        </button>
      </form>
    </div>
  );
}
