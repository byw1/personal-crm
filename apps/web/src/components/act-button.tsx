'use client';

import { useState } from 'react';
import { Spinner, accentButtonClass } from './ui';

/** The one button on a digest-email action page. */
export function ActButton({ token, label }: { token: string; label: string }) {
  const [state, setState] = useState<'idle' | 'busy' | { ok: boolean; message: string }>('idle');
  if (typeof state === 'object') {
    return (
      <div className="space-y-3">
        <p
          role="status"
          className={`text-sm ${state.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}
        >
          {state.ok ? '✓ ' : ''}
          {state.message}
        </p>
        <a href="/" className="text-sm underline">
          Open the CRM
        </a>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={`${accentButtonClass} w-full`}
      disabled={state === 'busy'}
      onClick={async () => {
        setState('busy');
        try {
          const res = await fetch('/api/notify/act', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token }),
          });
          const r = (await res.json()) as { ok: boolean; message: string; url?: string };
          if (r.url) window.location.href = r.url;
          setState({ ok: r.ok, message: r.message });
        } catch {
          setState({ ok: false, message: 'Couldn’t reach the CRM. Try again.' });
        }
      }}
    >
      {state === 'busy' ? <Spinner /> : null} {label}
    </button>
  );
}
