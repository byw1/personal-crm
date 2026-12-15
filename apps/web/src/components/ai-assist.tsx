'use client';

import { useState, useTransition } from 'react';
import {
  aiAddTalkingPoint,
  aiCatchMeUp,
  aiDraftCheckIn,
  aiSuggestTalkingPoints,
} from '@/server/ai-actions';
import { inputClass, linkButtonClass, quietButtonClass } from './ui';

/**
 * AI assist on the person page: a "Catch me up" brief, suggested things to
 * talk about, and a drafted check-in text. Only rendered when the feature is
 * on in Settings → AI; nothing is asked of Claude until a button is pressed.
 */

function Failure({ error }: { error: string | null }) {
  return error ? <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p> : null;
}

export function CatchMeUp({ personId, firstName }: { personId: string; firstName: string }) {
  const [brief, setBrief] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ask = () =>
    start(async () => {
      setError(null);
      const res = await aiCatchMeUp(personId);
      if (res.ok) setBrief(res.value);
      else setError(res.error);
    });
  return (
    <div>
      {brief ? (
        <p className="whitespace-pre-line text-[15px] leading-relaxed">{brief}</p>
      ) : (
        <p className="text-sm text-neutral-500">
          A short brief on {firstName} from your notes, for before you meet.
        </p>
      )}
      <div className="mt-3 flex items-center gap-3">
        <button type="button" onClick={ask} disabled={pending} className={quietButtonClass}>
          {pending ? 'Reading your notes…' : brief ? 'Again' : '✨ Catch me up'}
        </button>
        {brief ? (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            Written by Claude from your notes
          </span>
        ) : null}
      </div>
      <Failure error={error} />
    </div>
  );
}

export function SuggestTalkingPoints({ personId }: { personId: string }) {
  const [points, setPoints] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const suggest = () =>
    start(async () => {
      setError(null);
      const res = await aiSuggestTalkingPoints(personId);
      if (res.ok) setPoints(res.value);
      else setError(res.error);
    });
  const add = (p: string) =>
    start(async () => {
      const res = await aiAddTalkingPoint(personId, p);
      if (res.ok) setPoints((xs) => xs?.filter((x) => x !== p) ?? null);
      else setError(res.error);
    });
  return (
    <div className="mt-3">
      {points && points.length > 0 ? (
        <ul className="mb-2 space-y-1">
          {points.map((p) => (
            <li key={p} className="flex items-start gap-2 text-sm">
              <span className="flex-1 text-neutral-700 dark:text-neutral-300">{p}</span>
              <button
                type="button"
                onClick={() => add(p)}
                disabled={pending}
                className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
              >
                + Add
              </button>
            </li>
          ))}
        </ul>
      ) : points ? (
        <p className="mb-2 text-sm text-neutral-500">Nothing new to suggest from the notes.</p>
      ) : null}
      <button type="button" onClick={suggest} disabled={pending} className={linkButtonClass}>
        {pending && !points ? 'Looking through your notes…' : '✨ Suggest from notes'}
      </button>
      <Failure error={error} />
    </div>
  );
}

const TONES = [
  { id: 'casual', label: 'Casual' },
  { id: 'warm', label: 'Warm' },
  { id: 'brief', label: 'Short' },
] as const;

export function DraftCheckIn({
  personId,
  firstName,
  phone,
}: {
  personId: string;
  firstName: string;
  phone: string | null;
}) {
  const [text, setText] = useState('');
  const [tone, setTone] = useState<(typeof TONES)[number]['id']>('casual');
  const [about, setAbout] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const draft = () =>
    start(async () => {
      setError(null);
      setCopied(false);
      const res = await aiDraftCheckIn(personId, { tone, about: about || undefined });
      if (res.ok) setText(res.value);
      else setError(res.error);
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError('Couldn’t copy. Select the text and copy it instead.');
    }
  };
  const sms = phone
    ? `sms:${phone.replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(text)}`
    : null;
  return (
    <div className="space-y-2">
      <div className="flex gap-1 text-xs" role="radiogroup" aria-label="Tone">
        {TONES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={tone === t.id}
            onClick={() => setTone(t.id)}
            className={`rounded-md px-2.5 py-1 ${
              tone === t.id
                ? 'bg-neutral-200 font-medium dark:bg-neutral-800'
                : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <input
        value={about}
        onChange={(e) => setAbout(e.target.value)}
        placeholder="About… (optional): their new job, grabbing dinner"
        aria-label="What the text is about"
        className={inputClass}
      />
      {text ? (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          aria-label={`Text to ${firstName}`}
          className={inputClass}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={draft} disabled={pending} className={quietButtonClass}>
          {pending ? 'Drafting…' : text ? 'Redo' : `✨ Draft a text to ${firstName}`}
        </button>
        {text ? (
          <>
            <button type="button" onClick={copy} className={linkButtonClass}>
              {copied ? 'Copied' : 'Copy'}
            </button>
            {sms ? (
              <a href={sms} className={linkButtonClass}>
                Open in Messages
              </a>
            ) : null}
          </>
        ) : null}
      </div>
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Nothing is sent. You copy it or open it in Messages.
      </p>
      <Failure error={error} />
    </div>
  );
}
