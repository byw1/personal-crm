'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { shortDay } from '@crm/core/shared';
import { previewCapture, saveCapture, undoTouch } from '@/server/checkin-actions';
import { aiPreviewCapture } from '@/server/ai-actions';
import type {
  CapturePerson,
  CapturePreview as RulesPreview,
  CaptureResult,
} from '@/server/model/capture';
import { useTextDraft } from './drafts';
import { buttonClass } from './ui';

const KIND_DONE: Record<string, string> = {
  meet: 'Logged a meetup',
  call: 'Logged a call',
  text: 'Logged a text',
  video: 'Logged a video call',
  email: 'Logged an email',
};

const KIND_LABEL: Record<string, string> = {
  meet: 'Met up',
  call: 'Call',
  text: 'Text',
  video: 'Video call',
  email: 'Email',
};

/** A preview, and whether Claude or the built-in rules read the line. */
type CapturePreview = RulesPreview & { source?: 'ai' | 'rules'; note?: string };

/**
 * One line for anything that happened: "Coffee with Sarah from Stripe,
 * follow up in 2 weeks". As you type it shows who it found (or will add),
 * how you were in touch and the follow-up day. Enter saves.
 *
 * With `ai` on (Settings → AI), Claude reads the line once you pause typing;
 * the built-in rules answer instantly meanwhile and stay as the fallback.
 */
export function QuickCapture({
  autoFocus,
  placeholder = 'Coffee with Sarah from Stripe, follow up in 2 weeks',
  ai = false,
  initialText = '',
  onSaved,
}: {
  autoFocus?: boolean;
  placeholder?: string;
  ai?: boolean;
  /** Start with this in the box (a note you texted yourself). */
  initialText?: string;
  /** Called after a save, e.g. to clear the suggestion it came from. */
  onSaved?: (result: CaptureResult) => void | Promise<void>;
}) {
  const [text, setText] = useState(initialText);
  const [preview, setPreview] = useState<CapturePreview | null>(null);
  // Per name: a person id, or "new" to add them.
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{
    text: string;
    people: { id: string; name: string }[];
    undo?: () => void;
  } | null>(null);
  const [pending, start] = useTransition();
  const [reading, setReading] = useState(false);
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Only the box on Today keeps a draft; one opened with text has its own source.
  const draft = useTextDraft(
    initialText || onSaved ? null : 'capture',
    'Quick capture',
    '',
    text,
    setText,
  );

  // Preview as they type (debounced); a stale answer never overwrites a newer one.
  useEffect(() => {
    const value = text.trim();
    if (!value) {
      setPreview(null);
      return;
    }
    const n = ++seq.current;
    const show = (pv: CapturePreview) => {
      setPreview(pv);
      setPicks((old) => {
        const next: Record<string, string> = {};
        for (const nm of pv.names) next[nm.text] = old[nm.text] ?? nm.pick ?? 'new';
        return next;
      });
    };
    let aiAnswered = false;
    const t = setTimeout(async () => {
      const res = await previewCapture(value);
      if (n !== seq.current || !res.ok || aiAnswered) return;
      show({ ...res.value, source: 'rules' });
    }, 250);
    // Claude reads it once typing pauses; a newer keystroke cancels this one.
    const tAi = ai
      ? setTimeout(async () => {
          setReading(true);
          const res = await aiPreviewCapture(value);
          if (n !== seq.current) return;
          setReading(false);
          if (!res.ok) return;
          aiAnswered = true;
          show(res.value);
        }, 900)
      : undefined;
    return () => {
      clearTimeout(t);
      if (tAi) clearTimeout(tAi);
      setReading(false);
    };
  }, [text, ai]);

  const people = (): CapturePerson[] => {
    if (!preview) return [];
    const out: CapturePerson[] = preview.names.map((n) => {
      const pick = picks[n.text] ?? n.pick ?? 'new';
      return pick === 'new' ? { firstName: n.firstName, lastName: n.lastName } : { id: pick };
    });
    for (const m of preview.mentioned) out.push({ id: m.id });
    return out;
  };

  const nameFor = (p: CapturePerson) => {
    if (!('id' in p)) return [p.firstName, p.lastName].filter(Boolean).join(' ');
    const fromName = preview?.names.flatMap((n) => n.candidates).find((c) => c.id === p.id);
    return fromName?.name ?? preview?.mentioned.find((m) => m.id === p.id)?.name ?? '';
  };

  const save = () => {
    const value = text.trim();
    if (!value || pending) return;
    start(async () => {
      // Make sure the preview matches what's in the box before saving.
      let pv = preview;
      if (!pv || pv.parsed.text !== value.replace(/\s+/g, ' ')) {
        const res = await previewCapture(value);
        if (!res.ok) return setError(res.error);
        pv = res.value;
        setPreview(pv);
      }
      const who =
        pv === preview
          ? people()
          : pv.names
              .map((n): CapturePerson =>
                n.pick ? { id: n.pick } : { firstName: n.firstName, lastName: n.lastName },
              )
              .concat(pv.mentioned.map((m) => ({ id: m.id })));
      // Keep Claude's reading of who/how/when, not just the names it found.
      const res = await saveCapture(
        value,
        who,
        pv.source === 'ai'
          ? { kind: pv.parsed.kind, company: pv.parsed.company, followUp: pv.parsed.followUp }
          : undefined,
      );
      if (!res.ok) return setError(res.error);
      setError(null);
      const r = res.value;
      const names = who.map((p, i) => ({ id: r.personIds[i] ?? '', name: nameFor(p) }));
      const bits = [
        r.touchId ? (KIND_DONE[pv.parsed.kind ?? ''] ?? 'Logged a touch') : 'Saved a note',
        r.created.length ? `added ${r.created.length} new` : null,
        pv.parsed.followUp ? `reminder ${shortDay(pv.parsed.followUp.dueOn)}` : null,
      ].filter(Boolean);
      const firstId = r.personIds[0];
      const touchId = r.touchId;
      setSaved({
        text: bits.join(', '),
        people: names.filter((n) => n.id),
        undo:
          touchId && firstId && r.created.length === 0 && !r.reminderId
            ? () => start(async () => void (await undoTouch(firstId, touchId), setSaved(null)))
            : undefined,
      });
      draft.clear();
      setText('');
      setPreview(null);
      setPicks({});
      if (onSaved) await onSaved(r);
      else inputRef.current?.focus();
    });
  };

  const fu = preview?.parsed.followUp;
  return (
    <div className="space-y-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSaved(null);
            setError(null);
          }}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label="Quick capture"
          enterKeyHint="done"
          className="block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 text-[15px] outline-none placeholder:text-neutral-400 focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-100 dark:focus:ring-neutral-100"
        />
        <button type="submit" disabled={pending || !text.trim()} className={buttonClass}>
          {pending ? 'Saving…' : 'Save'}
        </button>
      </form>

      {preview && text.trim() ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-live="polite">
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
            {preview.parsed.kind ? KIND_LABEL[preview.parsed.kind] : 'Note'}
          </span>
          {preview.names.map((n) => (
            <select
              key={n.text}
              aria-label={`Who is ${n.text}?`}
              value={picks[n.text] ?? n.pick ?? 'new'}
              onChange={(e) => setPicks((p) => ({ ...p, [n.text]: e.target.value }))}
              className={`rounded-full border bg-transparent py-0.5 pl-2 pr-6 text-xs ${
                n.ambiguous ? 'border-amber-500' : 'border-neutral-300 dark:border-neutral-700'
              }`}
            >
              {n.candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.company ? ` (${c.company})` : ''}
                </option>
              ))}
              <option value="new">
                + New: {n.text}
                {preview.parsed.company ? ` at ${preview.parsed.company}` : ''}
              </option>
            </select>
          ))}
          {preview.mentioned.map((m) => (
            <span
              key={m.id}
              className="rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800"
            >
              {m.name}
            </span>
          ))}
          {preview.names.length === 0 && preview.mentioned.length === 0 ? (
            <span className="text-amber-700 dark:text-amber-400">
              Say who: “with Sarah”, “Called Tom”
            </span>
          ) : null}
          {preview.source === 'ai' ? (
            <span className="text-neutral-500 dark:text-neutral-400" title="Read by Claude">
              ✨ Claude
            </span>
          ) : reading ? (
            <span className="text-neutral-500 dark:text-neutral-400">Claude is reading…</span>
          ) : preview.note ? (
            <span className="text-neutral-500 dark:text-neutral-400" title={preview.note}>
              Read by the built-in rules
            </span>
          ) : null}
          {fu ? (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              ⏰ {fu.title ?? 'Follow up'} · {shortDay(fu.dueOn)}
            </span>
          ) : null}
        </div>
      ) : null}

      {text.trim() ? draft.banner : null}
      {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      {saved ? (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          {saved.text}
          {saved.people.length ? ' · ' : ''}
          {saved.people.map((p, i) => (
            <span key={p.id}>
              {i > 0 ? ', ' : ''}
              <Link
                href={`/people/${p.id}`}
                className="font-medium underline-offset-2 hover:underline"
              >
                {p.name}
              </Link>
            </span>
          ))}
          {saved.undo ? (
            <>
              {' · '}
              <button type="button" className="font-medium underline" onClick={saved.undo}>
                Undo
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
