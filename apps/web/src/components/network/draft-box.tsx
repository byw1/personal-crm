'use client';

import { useEffect, useId, useState } from 'react';
import { inputClass, quietButtonClass } from '@/components/ui';

/**
 * A drafted text you can edit, copy, or open in Messages. Nothing is sent
 * from here: you send it yourself.
 */
export function DraftBox({
  text,
  phone,
  label = 'Draft',
  rows = 4,
}: {
  text: string;
  phone?: string | null;
  label?: string;
  rows?: number;
}) {
  const id = useId();
  const [value, setValue] = useState(text);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A new draft from the server (a different person, new dates) replaces an untouched one.
  useEffect(() => setValue(text), [text]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError('Couldn’t copy. Select the text and copy it instead.');
    }
  };
  const sms = phone
    ? `sms:${phone.replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(value)}`
    : null;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        rows={rows}
        onChange={(e) => setValue(e.target.value)}
        className={`${inputClass} resize-y`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={copy} className={quietButtonClass}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        {sms ? (
          <a href={sms} className={quietButtonClass}>
            Open in Messages
          </a>
        ) : null}
        <span role="status" className="text-xs text-neutral-500">
          {error ?? (copied ? 'Copied to the clipboard.' : '')}
        </span>
      </div>
    </div>
  );
}

/** A "Draft a text" disclosure: the draft stays out of the way until asked for. */
export function DraftDisclosure({
  summary = 'Draft a text',
  ...props
}: Parameters<typeof DraftBox>[0] & { summary?: string }) {
  return (
    <details className="group mt-2">
      <summary className="cursor-pointer select-none text-sm font-medium text-accent-700 hover:underline dark:text-accent-400">
        {summary}
      </summary>
      <div className="mt-2">
        <DraftBox {...props} />
      </div>
    </details>
  );
}
