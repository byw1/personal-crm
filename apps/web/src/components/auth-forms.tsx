'use client';

import { useActionState } from 'react';
import { MIN_PASSWORD_LENGTH_UI } from './constants';
import { login, setupOwner, type FormState } from '@/server/auth-actions';
import { Field } from './auth-card';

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

export function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="space-y-4" key={state ? JSON.stringify(state) : 'blank'}>
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        defaultValue={state?.values?.email}
      />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <ErrorLine state={state} />
      <Submit pending={pending}>{pending ? 'Signing in…' : 'Sign in'}</Submit>
    </form>
  );
}
