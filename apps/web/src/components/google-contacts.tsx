'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  connectGoogleAction,
  disconnectGoogleAction,
  saveGoogleOptionsAction,
  syncGoogleNowAction,
} from '@/server/google-actions';
import type { GoogleState } from '@/server/google/settings';
import { buttonClass, inputClass, linkButtonClass, quietButtonClass } from './ui';

type Msg = { ok: boolean; message: string } | null;

function Status({ message }: { message: Msg }) {
  return (
    <p
      role="status"
      className={`text-sm empty:hidden ${message?.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}
    >
      {message?.message}
    </p>
  );
}

/** The last setup step: paste the client, go to Google. */
export function GoogleConnectForm({
  clientId,
  hasSecret,
  canConnect,
  again,
}: {
  clientId: string;
  hasSecret: boolean;
  canConnect: boolean;
  again: boolean;
}) {
  const [id, setId] = useState(clientId);
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setMessage(null);
          const r = await connectGoogleAction({ clientId: id, clientSecret: secret || undefined });
          if (r.ok) window.location.assign(r.url);
          else setMessage(r);
        });
      }}
    >
      <div>
        <label htmlFor="google-id" className="text-sm font-medium">
          Client ID
        </label>
        <input
          id="google-id"
          required
          spellCheck={false}
          autoComplete="off"
          value={id}
          onChange={(e) => setId(e.target.value)}
          placeholder="1234567890-abc.apps.googleusercontent.com"
          className={`${inputClass} mt-1 font-mono`}
        />
      </div>
      <div>
        <label htmlFor="google-secret" className="text-sm font-medium">
          Client secret
        </label>
        <input
          id="google-secret"
          type="password"
          required={!hasSecret}
          spellCheck={false}
          autoComplete="off"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder={hasSecret ? 'Saved. Paste a new one to change it.' : 'GOCSPX-…'}
          className={`${inputClass} mt-1 font-mono`}
        />
      </div>
      <button type="submit" disabled={pending || !canConnect} className={buttonClass}>
        {pending ? 'Opening Google…' : again ? 'Connect again' : 'Connect Google'}
      </button>
      <Status message={message} />
    </form>
  );
}

/** What to bring in, with "Sync now" and "Disconnect". */
export function GoogleOptionsForm({ state }: { state: GoogleState }) {
  const router = useRouter();
  const [newPeople, setNewPeople] = useState<string>(state.newPeople);
  const [autoFill, setAutoFill] = useState(state.autoFill);
  const [label, setLabel] = useState(state.label ?? '');
  const [message, setMessage] = useState<Msg>(null);
  const [busy, setBusy] = useState<'save' | 'sync' | 'off' | null>(null);
  const [, start] = useTransition();
  const run = (what: NonNullable<typeof busy>, action: () => Promise<Msg>) => {
    setBusy(what);
    setMessage(null);
    start(async () => {
      try {
        setMessage(await action());
      } finally {
        setBusy(null);
        router.refresh();
      }
    });
  };
  return (
    <form
      className="space-y-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        run('save', () => saveGoogleOptionsAction({ newPeople, autoFill, label: label || null }));
      }}
    >
      <div>
        <label htmlFor="google-label" className="font-medium">
          Who to sync
        </label>
        <select
          id="google-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className={`${inputClass} mt-1`}
        >
          <option value="">Everyone in Google Contacts</option>
          {state.labels.map((l) => (
            <option key={l.id} value={l.id}>
              Only people labelled {l.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="google-new" className="font-medium">
          When someone in Google isn’t here
        </label>
        <select
          id="google-new"
          value={newPeople}
          onChange={(e) => setNewPeople(e.target.value)}
          className={`${inputClass} mt-1`}
        >
          <option value="ask">Ask me on Suggestions</option>
          <option value="add">Add them</option>
          <option value="ignore">Leave them out</option>
        </select>
      </div>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={autoFill}
          onChange={(e) => setAutoFill(e.target.checked)}
        />
        <span>
          Fill in missing details without asking
          <span className="block text-xs text-neutral-500">
            New phones, emails, birthdays and jobs for people already here. It only adds; it never
            replaces what you wrote.
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy !== null} className={buttonClass}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run('sync', syncGoogleNowAction)}
          className={quietButtonClass}
        >
          {busy === 'sync' ? 'Reading…' : 'Sync now'}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run('off', disconnectGoogleAction)}
          className={linkButtonClass}
        >
          Disconnect
        </button>
      </div>
      <Status message={message} />
    </form>
  );
}
