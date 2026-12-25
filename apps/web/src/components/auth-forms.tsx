'use client';

import Link from 'next/link';
import { useActionState, useCallback, useRef } from 'react';
import { MIN_PASSWORD_LENGTH_UI } from './constants';
import { login, setupOwner, type FormState } from '@/server/auth-actions';
import { Field } from './auth-card';
import { PasskeySignIn, useWebAuthn } from './passkeys';

function Submit({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
    >
      {children}
    </button>
  );
}

function ErrorLine({ state }: { state: FormState }) {
  return state?.error ? (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {state.error}
    </p>
  ) : null;
}

export function SetupForm() {
  const [state, action, pending] = useActionState(setupOwner, undefined);
  return (
    <form action={action} className="space-y-4" key={state ? JSON.stringify(state) : 'blank'}>
      <Field label="Your name" name="name" autoComplete="name" defaultValue={state?.values?.name} />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        defaultValue={state?.values?.email}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        hint={`At least ${MIN_PASSWORD_LENGTH_UI} characters.`}
      />
      <ErrorLine state={state} />
      <Submit pending={pending}>{pending ? 'Creating…' : 'Create account'}</Submit>
    </form>
  );
}

/**
 * Sign in. Where passkeys work at this address (https, or localhost) the
 * Face ID / Touch ID button comes first and the password form is the
 * fallback; elsewhere it's the password form alone.
 */
export function LoginForm({ passkeys, next = '/' }: { passkeys: boolean; next?: string }) {
  const [state, action, pending] = useActionState(login, undefined);
  const webauthn = useWebAuthn();
  const showPasskey = passkeys && webauthn === true;
  const rememberRef = useRef<HTMLInputElement>(null);
  const remember = useCallback(() => rememberRef.current?.checked ?? true, []);
  const rememberDefault = state?.values ? state.values.remember === 'on' : true;

  return (
    <div className="space-y-6">
      {showPasskey ? (
        <>
          <PasskeySignIn remember={remember} next={next} />
          <div className="flex items-center gap-3 text-xs text-neutral-500">
            <span className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
            or use your password
            <span className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
          </div>
        </>
      ) : null}
      <form action={action} className="space-y-4" key={state ? JSON.stringify(state) : 'blank'}>
        <input type="hidden" name="next" value={next} />
        <Field
          label="Email"
          name="email"
          type="email"
          // "webauthn" lets the keyboard offer the saved passkey (autofill).
          autoComplete={passkeys ? 'username webauthn' : 'email'}
          defaultValue={state?.values?.email}
        />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
        <label className="flex items-center gap-2 text-sm">
          <input
            ref={rememberRef}
            type="checkbox"
            name="remember"
            defaultChecked={rememberDefault}
            className="h-4 w-4 rounded border-neutral-300"
          />
          Remember this device for 90 days
        </label>
        <ErrorLine state={state} />
        <Submit pending={pending}>{pending ? 'Signing in…' : 'Sign in'}</Submit>
      </form>
      <p className="text-center text-sm">
        <Link href="/recover" className="text-neutral-500 hover:underline">
          Forgot your password?
        </Link>
      </p>
    </div>
  );
}
