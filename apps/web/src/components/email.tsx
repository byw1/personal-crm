'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  disconnectEmailAction,
  saveEmailSettingsAction,
  syncEmailNowAction,
} from '@/server/email-actions';
import type { EmailSettings } from '@/server/email/settings';
import { buttonClass, inputClass, linkButtonClass, quietButtonClass } from './ui';

export interface ProviderOption {
  id: string;
  label: string;
  host: string;
  passwordUrl: string | null;
  passwordHelp: string;
}

type Msg = { tone: 'good' | 'bad'; text: string } | null;

function Status({ message }: { message: Msg }) {
  if (!message) return null;
  return (
    <p
      role="status"
      className={`text-sm ${message.tone === 'good' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}
    >
      {message.text}
    </p>
  );
}

/** Settings → Email: pick the provider, paste an app password, connect. */
export function EmailSettingsForm({
  initial,
  providers,
}: {
  initial: EmailSettings;
  providers: ProviderOption[];
}) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [provider, setProvider] = useState<string>(initial.provider);
  const [user, setUser] = useState(initial.user);
  const [password, setPassword] = useState('');
  const [host, setHost] = useState(initial.provider === 'other' ? initial.host : '');
  const [port, setPort] = useState(String(initial.port));
  const [aliases, setAliases] = useState(initial.aliases.join(', '));
  const [logTouches, setLogTouches] = useState(initial.logTouches);
  const [radar, setRadar] = useState(initial.radar);
  const [lookback, setLookback] = useState(String(initial.lookbackDays));
  const [message, setMessage] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const preset = providers.find((p) => p.id === provider) ?? providers[0]!;

  const save = (enabled: boolean) =>
    start(async () => {
      setMessage(null);
      const res = await saveEmailSettingsAction({
        enabled,
        provider,
        user,
        password: password || undefined,
        host: provider === 'other' ? host : undefined,
        port: provider === 'other' ? Number(port) : undefined,
        aliases: aliases
          .split(/[\s,;]+/)
          .map((a) => a.trim())
          .filter(Boolean),
        logTouches,
        radar,
        lookbackDays: Number(lookback),
      });
      if (!res.ok) {
        setMessage({ tone: 'bad', text: res.error });
        router.refresh();
        return;
      }
      setS(res.value);
      setPassword('');
      setMessage({ tone: 'good', text: res.message });
      router.refresh();
    });

  const disconnect = () =>
    start(async () => {
      const res = await disconnectEmailAction();
      if (res.ok) {
        setS(res.value);
        setMessage({ tone: 'good', text: res.message });
      }
      router.refresh();
    });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save(true);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="email-provider" className="text-sm font-medium">
            Email provider
          </label>
          <select
            id="email-provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            className={`${inputClass} mt-1`}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="email-user" className="text-sm font-medium">
            Your email address
          </label>
          <input
            id="email-user"
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={user}
            onChange={(e) => setUser(e.target.value)}
            placeholder="you@gmail.com"
            className={`${inputClass} mt-1`}
          />
        </div>
      </div>

      {provider === 'other' ? (
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <div>
            <label htmlFor="email-host" className="text-sm font-medium">
              IMAP server
            </label>
            <input
              id="email-host"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="imap.example.com"
              spellCheck={false}
              className={`${inputClass} mt-1`}
            />
          </div>
          <div>
            <label htmlFor="email-port" className="text-sm font-medium">
              Port
            </label>
            <input
              id="email-port"
              inputMode="numeric"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className={`${inputClass} mt-1`}
            />
          </div>
        </div>
      ) : null}

      <div>
        <label htmlFor="email-password" className="text-sm font-medium">
          App password
        </label>
        <input
          id="email-password"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={
            s.hasPassword ? 'Saved. Paste a new one to change it.' : 'xxxx xxxx xxxx xxxx'
          }
          className={`${inputClass} mt-1 font-mono`}
        />
        <p className="mt-1 text-xs text-neutral-500">
          {preset.passwordHelp}{' '}
          {preset.passwordUrl ? (
            <a href={preset.passwordUrl} target="_blank" rel="noreferrer" className="underline">
              Make one
            </a>
          ) : null}
        </p>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">More options</summary>
        <div className="mt-3 space-y-4">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={logTouches}
              onChange={(e) => setLogTouches(e.target.checked)}
            />
            <span>
              Log emails as touches
              <span className="block text-xs text-neutral-500">
                Emailing someone counts as being in touch and resets their check-in clock. One touch
                per conversation per day.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={radar}
              onChange={(e) => setRadar(e.target.checked)}
            />
            <span>
              Spot job changes
              <span className="block text-xs text-neutral-500">
                Reads signatures and new work addresses, and suggests “Sarah moved to Figma” on
                Suggestions. Nothing changes until you say so.
              </span>
            </span>
          </label>
          <div>
            <label htmlFor="email-aliases" className="font-medium">
              Your other addresses
            </label>
            <input
              id="email-aliases"
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              placeholder="me@work.com, old@hotmail.com"
              spellCheck={false}
              className={`${inputClass} mt-1`}
            />
            <span className="mt-1 block text-xs text-neutral-500">
              Mail from these counts as you writing. Separate with commas.
            </span>
          </div>
          <div>
            <label htmlFor="email-lookback" className="font-medium">
              On the first sync, read back
            </label>
            <select
              id="email-lookback"
              value={lookback}
              onChange={(e) => setLookback(e.target.value)}
              className={`${inputClass} mt-1 !w-48`}
            >
              <option value="30">1 month</option>
              <option value="90">3 months</option>
              <option value="180">6 months</option>
              <option value="365">1 year</option>
            </select>
          </div>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? 'Connecting…' : s.enabled ? 'Save' : 'Connect'}
        </button>
        {s.enabled ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => save(false)}
              className={quietButtonClass}
            >
              Pause
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={disconnect}
              className={linkButtonClass}
            >
              Disconnect
            </button>
          </>
        ) : s.hasPassword ? (
          <button type="button" disabled={pending} onClick={disconnect} className={linkButtonClass}>
            Forget the password
          </button>
        ) : null}
        <span
          className={`text-sm ${s.enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-neutral-500'}`}
        >
          {s.enabled ? 'On' : 'Off'}
        </span>
      </div>
      <Status message={message} />
    </form>
  );
}

/** "Sync now" with its result. */
export function SyncEmailButton() {
  const router = useRouter();
  const [message, setMessage] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={pending}
        className={quietButtonClass}
        onClick={() =>
          start(async () => {
            setMessage(null);
            const r = await syncEmailNowAction();
            setMessage({ tone: r.ok ? 'good' : 'bad', text: r.message });
            router.refresh();
          })
        }
      >
        {pending ? 'Reading…' : 'Sync now'}
      </button>
      <Status message={message} />
    </div>
  );
}
