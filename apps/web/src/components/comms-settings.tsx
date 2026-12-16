'use client';

import { useState, useTransition } from 'react';
import { disconnectCommsAction, saveCommsSecretAction } from '@/server/comms-actions';
import type { CommsState } from '@/server/comms/settings';
import { buttonClass, inputClass, linkButtonClass } from './ui';

/** Step 2 of connecting Comms: paste the signing secret, or disconnect. */
export function CommsSecretForm({ initial }: { initial: CommsState }) {
  const [s, setS] = useState(initial);
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      setMessage(null);
      const res = await saveCommsSecretAction(secret);
      if (!res.ok) return setMessage({ tone: 'bad', text: res.error });
      setS(res.value);
      setSecret('');
      setMessage({
        tone: 'good',
        text: 'Saved. Now click Test connection on the app in Comms to check it.',
      });
    });

  const disconnect = () =>
    start(async () => {
      if (
        !confirm(
          'Disconnect Comms? It won’t be able to read or log anything until you paste a secret again.',
        )
      )
        return;
      const res = await disconnectCommsAction();
      if (res.ok) setS(res.value);
      setMessage({ tone: 'good', text: 'Disconnected.' });
    });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label htmlFor="comms-secret" className="block text-sm font-medium">
        Signing secret from Comms
      </label>
      <input
        id="comms-secret"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
        placeholder={s.hasSecret ? `Saved secret ending in ${s.secretHint ?? '…'}` : 'cps_…'}
        className={`${inputClass} font-mono`}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || !secret.trim()} className={buttonClass}>
          {s.hasSecret ? 'Replace secret' : 'Connect'}
        </button>
        {s.hasSecret ? (
          <button type="button" disabled={pending} onClick={disconnect} className={linkButtonClass}>
            Disconnect
          </button>
        ) : null}
      </div>
      {message ? (
        <p
          role="status"
          className={`text-sm ${message.tone === 'good' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}
        >
          {message.text}
        </p>
      ) : null}
    </form>
  );
}
