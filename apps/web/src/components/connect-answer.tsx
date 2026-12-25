'use client';

import { useState } from 'react';
import { answerConnectAction } from '@/server/claude-actions';
import { Spinner, accentButtonClass, quietButtonClass } from './ui';

/** What the app may do, and the yes and no buttons on the approval screen. */
export function ConnectAnswer({ params }: { params: Record<string, string> }) {
  const [scope, setScope] = useState<'write' | 'read'>('write');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = async (choice: 'write' | 'read' | 'no') => {
    setBusy(true);
    setError(null);
    try {
      const res = await answerConnectAction(params, choice);
      if (!res.ok) return setError(res.error);
      setDone(true);
      // Set from here rather than a redirect: the page's own rules only allow forms to this site.
      window.location.href = res.url;
    } catch {
      setError('That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p role="status" className="mt-5 text-sm">
        Done. You can close this page and go back to the app.
      </p>
    );
  }
  return (
    <div className="mt-5 space-y-4">
      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1 font-medium">What it may do</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="scope"
            className="mt-0.5"
            checked={scope === 'write'}
            onChange={() => setScope('write')}
          />
          <span>
            Read and change
            <span className="block text-xs text-neutral-500">
              Log calls, add notes and reminders, draft texts. It can’t send anything.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="scope"
            className="mt-0.5"
            checked={scope === 'read'}
            onChange={() => setScope('read')}
          />
          <span>
            Read only
            <span className="block text-xs text-neutral-500">
              Answer questions, change nothing.
            </span>
          </span>
        </label>
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className={accentButtonClass}
          disabled={busy}
          onClick={() => void answer(scope)}
        >
          {busy ? <Spinner /> : null} Allow
        </button>
        <button
          type="button"
          className={quietButtonClass}
          disabled={busy}
          onClick={() => void answer('no')}
        >
          Don’t allow
        </button>
      </div>
    </div>
  );
}
