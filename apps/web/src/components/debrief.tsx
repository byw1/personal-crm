'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { cleanTranscript, TRANSCRIPT_FILE_TYPES } from '@crm/core/shared';
import {
  dismissMeetingAction,
  draftDebriefAction,
  logMeetingAction,
  saveDebriefAction,
} from '@/server/debrief-actions';
import type {
  DebriefDraft,
  DebriefMeeting,
  DebriefMode,
  DebriefPersonDraft,
} from '@/server/model/debrief';
import type { TouchKind } from '@/server/model/mutations';
import { PersonPicker, type PickedPerson } from './person-picker';
import { useTextDraft } from './drafts';
import { useToast } from './shell/toast';
import {
  accentButtonClass,
  buttonClass,
  chipClass,
  inputClass,
  linkButtonClass,
  quietButtonClass,
  Spinner,
} from './ui';

const KINDS: { id: TouchKind; label: string }[] = [
  { id: 'meet', label: 'In person' },
  { id: 'video', label: 'Video call' },
  { id: 'call', label: 'Call' },
  { id: 'text', label: 'Texts' },
  { id: 'email', label: 'Email' },
];

function when(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// ─── Listening ────────────────────────────────────────────────────────────────

/* The browser's speech recognition (Safari, Chrome, Edge). Typed loosely: it
   isn't in TypeScript's DOM types everywhere. */
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as
    (new () => Recognition) | null;
}

/**
 * Speech to text in the browser. Words land in the text box as you speak;
 * stopping keeps them there to edit. Returns null support where the browser
 * can't listen (then the keyboard's own dictation key works instead).
 */
function useListening(onFinal: (text: string) => void) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;

  useEffect(() => setSupported(!!recognitionClass()), []);

  const stop = useCallback(() => {
    rec.current?.stop();
  }, []);

  const start = useCallback(() => {
    const R = recognitionClass();
    if (!R || rec.current) return;
    setError(null);
    const r = new R();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || 'en-US';
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalRef.current(res[0].transcript.trim());
        else live += res[0].transcript;
      }
      setInterim(live.trim());
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setError('The microphone is blocked. Allow it for this site, or type instead.');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        setError('Listening stopped. Tap the mic to carry on, or type.');
      }
    };
    r.onend = () => {
      rec.current = null;
      setListening(false);
      setInterim('');
    };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      rec.current = null;
      setError('Couldn’t start listening. Type instead, or use your keyboard’s mic.');
    }
  }, []);

  useEffect(() => () => rec.current?.abort(), []);

  return { supported, listening, interim, error, start, stop };
}

/**
 * The big mic button: hold to talk, let go to stop. A quick tap starts it
 * and a second tap stops, for long debriefs. Space or Enter toggles.
 */
function MicButton({
  listening,
  start,
  stop,
}: {
  listening: boolean;
  start: () => void;
  stop: () => void;
}) {
  const pressedAt = useRef<number | null>(null);
  return (
    <button
      type="button"
      aria-pressed={listening}
      aria-label={listening ? 'Stop listening' : 'Hold to talk'}
      className={`relative flex h-24 w-24 shrink-0 touch-none select-none items-center justify-center rounded-full text-white shadow-gloss-accent transition-transform active:scale-95 ${
        listening
          ? 'bg-gradient-to-b from-rose-500 to-rose-700'
          : 'bg-gradient-to-b from-accent-600 to-accent-700'
      }`}
      onPointerDown={(e) => {
        e.preventDefault();
        if (listening) {
          pressedAt.current = null;
          stop();
          return;
        }
        pressedAt.current = Date.now();
        start();
      }}
      onPointerUp={() => {
        // Held: let go to stop. Tapped: keep listening until the next tap.
        if (pressedAt.current && Date.now() - pressedAt.current > 600) stop();
        pressedAt.current = null;
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (listening) stop();
          else start();
        }
      }}
    >
      {listening ? (
        <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-rose-500/30" />
      ) : null}
      <svg aria-hidden viewBox="0 0 24 24" className="h-10 w-10" fill="currentColor">
        <path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 1 0-7 0v6A3.5 3.5 0 0 0 12 15Z" />
        <path d="M18 11.5a.75.75 0 0 0-1.5 0 4.5 4.5 0 0 1-9 0 .75.75 0 0 0-1.5 0 6 6 0 0 0 5.25 5.95V20h-2.5a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-2.5v-2.55A6 6 0 0 0 18 11.5Z" />
      </svg>
    </button>
  );
}

// ─── The page ─────────────────────────────────────────────────────────────────

export function DebriefFlow({
  meeting,
  initialPeople,
  initialMode,
  ai,
  today,
}: {
  meeting: DebriefMeeting | null;
  initialPeople: PickedPerson[];
  initialMode: DebriefMode;
  ai: boolean;
  today: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [mode, setMode] = useState<DebriefMode>(initialMode);
  const startText = meeting?.kind === 'transcript' ? (meeting.text ?? '') : '';
  const [text, setText] = useState(startText);
  const [title, setTitle] = useState(meeting?.title ?? '');
  const [draft, setDraft] = useState<DebriefDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{
    message: string;
    people: { id: string; name: string }[];
  } | null>(null);
  const [meetingDone, setMeetingDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const kept = useTextDraft(
    `debrief:${meeting?.id ?? 'new'}`,
    meeting ? `Debrief of ${title || 'a meeting'}` : 'A debrief',
    startText,
    text,
    setText,
  );

  const appendSpoken = useCallback((words: string) => {
    if (!words) return;
    setText((t) => (t && !/\s$/.test(t) ? `${t} ${words}` : `${t}${words}`));
  }, []);
  const listen = useListening(appendSpoken);

  const pickedIds = () =>
    formRef.current ? new FormData(formRef.current).getAll('people').map(String) : [];

  const sortIt = () => {
    listen.stop();
    setError(null);
    startTransition(async () => {
      const res = await draftDebriefAction({
        mode,
        text,
        personIds: pickedIds(),
        meetingId: meeting?.id ?? null,
        title: title || null,
      });
      if (!res.ok) setError(res.error);
      else setDraft(res.draft);
    });
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5_000_000) {
      setError('That file is too big. Paste the part that matters instead.');
      return;
    }
    const body = await file.text();
    setText(cleanTranscript(body));
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
  };

  const reset = () => {
    setDraft(null);
    setSaved(null);
    setText('');
    setError(null);
    if (meeting) router.push('/debrief');
  };

  if (saved) {
    return (
      <div
        role="status"
        className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900 dark:bg-emerald-950/40"
      >
        <p className="text-base font-medium">{saved.message}</p>
        <ul className="flex flex-wrap gap-2 text-sm">
          {saved.people.map((p) => (
            <li key={p.id}>
              <Link href={`/people/${p.id}`} className={quietButtonClass}>
                {p.name} →
              </Link>
            </li>
          ))}
        </ul>
        <button type="button" className={buttonClass} onClick={reset}>
          Debrief something else
        </button>
      </div>
    );
  }

  if (draft) {
    return (
      <DraftReview
        draft={draft}
        today={today}
        onBack={() => setDraft(null)}
        onSaved={(r) => {
          toast.show({ message: r.message, undo: r.undo });
          kept.clear();
          setSaved(r);
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {meeting ? (
        <MeetingCard
          meeting={meeting}
          done={meetingDone}
          onLog={() =>
            startTransition(async () => {
              const r = await logMeetingAction(meeting.id);
              toast.show(r);
              setMeetingDone(r.message);
            })
          }
          onDismiss={() =>
            startTransition(async () => {
              const r = await dismissMeetingAction(meeting.id);
              toast.show(r);
              setMeetingDone(
                meeting.kind === 'transcript' ? 'Dismissed.' : 'Marked as didn’t happen.',
              );
            })
          }
          pending={pending}
        />
      ) : null}

      {meetingDone ? null : (
        <form
          ref={formRef}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            sortIt();
          }}
        >
          <div role="tablist" aria-label="Debrief from" className="flex gap-2">
            {(
              [
                ['voice', 'Talk it through'],
                ['transcript', 'Paste meeting notes'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                className={chipClass(mode === id)}
                onClick={() => {
                  listen.stop();
                  setMode(id);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'voice' ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-neutral-200 bg-white p-5 text-center shadow-card dark:border-neutral-800 dark:bg-neutral-950 sm:flex-row sm:text-left">
              {listen.supported ? (
                <MicButton listening={listen.listening} start={listen.start} stop={listen.stop} />
              ) : null}
              <div className="min-w-0 space-y-1 text-sm">
                <p className="text-base font-medium">
                  {listen.listening
                    ? 'Listening… let go or tap again when you’re done.'
                    : listen.supported
                      ? 'Hold the mic and say how it went.'
                      : 'Say how it went.'}
                </p>
                <p className="text-neutral-500">
                  {listen.supported === false
                    ? 'This browser can’t listen here. Tap the mic on your keyboard to dictate, or type.'
                    : 'Who you saw, what’s new with them, anything you promised. Ramble: it gets sorted into notes, reminders and things to bring up next time for each person.'}
                </p>
                {listen.interim ? (
                  <p aria-live="polite" className="italic text-neutral-500">
                    {listen.interim}…
                  </p>
                ) : null}
                {listen.error ? (
                  <p role="alert" className="text-rose-600 dark:text-rose-400">
                    {listen.error}
                  </p>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium">Meeting</span>
                <input
                  className={`${inputClass} mt-1`}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Intro call with Stripe"
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium">Or open a file</span>
                <input
                  type="file"
                  accept={TRANSCRIPT_FILE_TYPES}
                  className="mt-1 block w-full text-sm file:mr-3 file:rounded-[9px] file:border file:border-neutral-200 file:bg-white file:px-3 file:py-1.5 file:text-sm dark:file:border-neutral-700 dark:file:bg-neutral-900"
                  onChange={(e) => readFile(e.target.files?.[0])}
                />
                <span className="mt-1 block text-xs text-neutral-500">
                  Zoom or Meet captions (.vtt, .srt), or notes from Granola or Wispr Flow (.txt,
                  .md).
                </span>
              </label>
            </div>
          )}

          <label className="block text-sm">
            <span className="font-medium">
              {mode === 'voice' ? 'What you said (edit anything)' : 'Transcript or notes'}
            </span>
            <textarea
              ref={textRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={mode === 'voice' ? 5 : 10}
              className={`${inputClass} mt-1`}
              placeholder={
                mode === 'voice'
                  ? 'Dinner with Sarah and Tom at Nopa. Sarah got the Figma job, starts in March. Tom’s training for the Chicago marathon. I said I’d send Sarah the book. Follow up with Tom in two weeks.'
                  : 'Paste a transcript or meeting notes. “Sarah Chen: …” lines are matched to people here.'
              }
            />
          </label>
          {kept.banner}

          <PersonPicker
            name="people"
            label={meeting ? 'Who else was there? (optional)' : 'Who was there? (optional)'}
            multiple
            initial={initialPeople}
            placeholder="Type a name, or just say them above"
          />

          {error ? (
            <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className={accentButtonClass}
              disabled={pending || (!text.trim() && !meeting)}
            >
              {pending ? <Spinner /> : null}
              {pending ? 'Sorting…' : 'Sort it out'}
            </button>
            <span className="text-xs text-neutral-500">
              {ai
                ? 'Claude sorts it. You check everything before it saves.'
                : 'Nothing saves until you check it. Turn on AI in Settings → AI for a smarter split per person.'}
            </span>
          </div>
        </form>
      )}
    </div>
  );
}

function MeetingCard({
  meeting,
  done,
  onLog,
  onDismiss,
  pending,
}: {
  meeting: DebriefMeeting;
  done: string | null;
  onLog: () => void;
  onDismiss: () => void;
  pending: boolean;
}) {
  const isNotes = meeting.kind === 'transcript';
  const waiting = meeting.status === 'pending';
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-card dark:border-neutral-800 dark:bg-neutral-950">
      <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">
        {isNotes ? 'Meeting notes' : 'How did it go?'}
      </p>
      <p className="mt-1 text-lg font-semibold">{meeting.title}</p>
      <p className="text-sm text-neutral-500">
        {[
          when(meeting.start),
          meeting.location,
          meeting.people.map((p) => p.name).join(', ') || null,
          meeting.others ? `${meeting.others} other${meeting.others === 1 ? '' : 's'}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {done ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span role="status">{done}</span>
          <Link href="/" className={linkButtonClass}>
            Back to Today
          </Link>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {!isNotes && waiting ? (
            <button type="button" className={buttonClass} disabled={pending} onClick={onLog}>
              Fine, just log it
            </button>
          ) : null}
          {waiting ? (
            <button
              type="button"
              className={quietButtonClass}
              disabled={pending}
              onClick={onDismiss}
            >
              {isNotes ? 'Not worth keeping' : 'Didn’t happen'}
            </button>
          ) : (
            <span className="text-sm text-neutral-500">Already logged. Add how it went below.</span>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Review ───────────────────────────────────────────────────────────────────

function DraftReview({
  draft: initial,
  today,
  onBack,
  onSaved,
}: {
  draft: DebriefDraft;
  today: string;
  onBack: () => void;
  onSaved: (r: {
    message: string;
    undo: string | null;
    people: { id: string; name: string }[];
  }) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [keepShared, setKeepShared] = useState(!!initial.sharedNote);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Unticked items per person: "note", "tp:0", "rem:1".
  const [off, setOff] = useState<Record<string, Set<string>>>({});

  const isOff = (key: string, item: string) => off[key]?.has(item) ?? false;
  const toggle = (key: string, item: string) =>
    setOff((o) => {
      const s = new Set(o[key] ?? []);
      if (s.has(item)) s.delete(item);
      else s.add(item);
      return { ...o, [key]: s };
    });
  const update = (key: string, patch: Partial<DebriefPersonDraft>) =>
    setDraft((d) => ({
      ...d,
      people: d.people.map((p) => (p.key === key ? { ...p, ...patch } : p)),
    }));

  const included = draft.people.filter((p) => p.action !== 'skip');

  const save = () => {
    setError(null);
    start(async () => {
      const res = await saveDebriefAction({
        kind: draft.kind,
        day: draft.day,
        summary: draft.summary,
        sharedNote: keepShared ? draft.sharedNote : null,
        meetingId: draft.meetingId,
        people: draft.people.map((p) => ({
          action: p.action,
          firstName: p.firstName,
          lastName: p.lastName,
          wasThere: p.wasThere,
          note: isOff(p.key, 'note') ? null : p.note,
          talkingPoints: p.talkingPoints.filter((_, i) => !isOff(p.key, `tp:${i}`)),
          reminders: p.reminders.filter((_, i) => !isOff(p.key, `rem:${i}`)),
        })),
      });
      if (!res.ok) setError(res.error);
      else onSaved(res);
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-neutral-500">
          {draft.source === 'ai'
            ? 'Claude sorted it. Untick anything wrong, then save.'
            : draft.aiNote
              ? `Claude couldn’t help (${draft.aiNote}), so the built-in rules sorted it. Check it, then save.`
              : 'Check who it’s about, then save.'}
        </p>
        <button type="button" className={linkButtonClass} onClick={onBack}>
          ← Edit what you said
        </button>
      </div>

      <div className="grid gap-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-card dark:border-neutral-800 dark:bg-neutral-950 sm:grid-cols-[1fr_auto]">
        <label className="block text-sm">
          <span className="font-medium">Log line</span>
          <input
            className={`${inputClass} mt-1`}
            value={draft.summary ?? ''}
            onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
            placeholder="Dinner at Nopa"
          />
        </label>
        <label className="block text-sm">
          <span className="font-medium">On</span>
          <input
            type="date"
            max={today}
            className={`${inputClass} mt-1`}
            value={draft.day}
            onChange={(e) => setDraft({ ...draft, day: e.target.value })}
          />
        </label>
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium">How you were in touch</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                aria-pressed={draft.kind === k.id}
                className={chipClass(draft.kind === k.id)}
                onClick={() => setDraft({ ...draft, kind: k.id })}
              >
                {k.label}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={draft.kind === null}
              className={chipClass(draft.kind === null)}
              onClick={() => setDraft({ ...draft, kind: null })}
            >
              Just notes
            </button>
          </div>
        </fieldset>
      </div>

      {draft.people.length === 0 ? (
        <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
          No one was found in that. Go back and pick who it was with.
        </p>
      ) : null}

      <ul className="space-y-3">
        {draft.people.map((p) => (
          <PersonCard
            key={p.key}
            p={p}
            kind={draft.kind}
            isOff={(item) => isOff(p.key, item)}
            toggle={(item) => toggle(p.key, item)}
            update={(patch) => update(p.key, patch)}
          />
        ))}
      </ul>

      {draft.sharedNote ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-card dark:border-neutral-800 dark:bg-neutral-950">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={keepShared}
              onChange={(e) => setKeepShared(e.target.checked)}
            />
            <span>
              <span className="font-medium">
                {draft.mode === 'transcript' ? 'Keep the notes' : 'Keep what you said as a note'}
              </span>
              <span className="block text-xs text-neutral-500">
                On {included[0]?.text ?? 'the first person'}’s page, mentioning everyone else so it
                shows on their pages too.
              </span>
            </span>
          </label>
          {keepShared ? (
            <textarea
              aria-label="Note"
              className={`${inputClass} mt-2`}
              rows={draft.mode === 'transcript' ? 8 : 4}
              value={draft.sharedNote}
              onChange={(e) => setDraft({ ...draft, sharedNote: e.target.value })}
            />
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={accentButtonClass}
          onClick={save}
          disabled={pending || included.length === 0}
        >
          {pending ? <Spinner /> : null}
          Save all
        </button>
        <span className="text-xs text-neutral-500">
          {included.length} {included.length === 1 ? 'person' : 'people'}. Undo from the toast if
          anything looks off.
        </span>
      </div>
    </div>
  );
}

function PersonCard({
  p,
  kind,
  isOff,
  toggle,
  update,
}: {
  p: DebriefPersonDraft;
  kind: TouchKind | null;
  isOff: (item: string) => boolean;
  toggle: (item: string) => void;
  update: (patch: Partial<DebriefPersonDraft>) => void;
}) {
  const skipped = p.action === 'skip';
  const matched = p.candidates.find((c) => c.id === p.action);
  const heading = matched?.name ?? p.text;
  return (
    <li
      className={`rounded-2xl border border-neutral-200 bg-white p-4 shadow-card dark:border-neutral-800 dark:bg-neutral-950 ${skipped ? 'opacity-60' : ''}`}
      aria-label={heading}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base font-semibold">{heading}</p>
        <select
          aria-label={`Who is ${p.text}?`}
          className={`${inputClass} !w-auto`}
          value={p.action}
          onChange={(e) => update({ action: e.target.value })}
        >
          {p.candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.company ? ` (${c.company})` : ''}
            </option>
          ))}
          <option value="new">Add {p.text} as someone new</option>
          <option value="skip">Leave out</option>
        </select>
      </div>
      {p.ambiguous && !skipped ? (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
          More than one {p.firstName} here. Check it’s the right one.
        </p>
      ) : null}
      {p.action === 'new' ? (
        <div className="mt-2 grid max-w-md grid-cols-2 gap-2">
          <input
            aria-label="First name"
            className={inputClass}
            value={p.firstName}
            onChange={(e) => update({ firstName: e.target.value })}
          />
          <input
            aria-label="Last name"
            className={inputClass}
            placeholder="Last name"
            value={p.lastName ?? ''}
            onChange={(e) => update({ lastName: e.target.value || null })}
          />
        </div>
      ) : null}

      {skipped ? null : (
        <div className="mt-3 space-y-2 text-sm">
          {kind ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={p.wasThere}
                onChange={(e) => update({ wasThere: e.target.checked })}
              />
              Was there (log it, which resets their check-in clock)
            </label>
          ) : null}
          {p.note !== null ? (
            <div className="flex items-start gap-2">
              <input
                type="checkbox"
                aria-label="Keep the note"
                className="mt-2.5"
                checked={!isOff('note')}
                onChange={() => toggle('note')}
              />
              <textarea
                aria-label={`Note on ${heading}`}
                className={`${inputClass} ${isOff('note') ? 'opacity-50' : ''}`}
                rows={Math.min(6, Math.max(2, Math.ceil(p.note.length / 80)))}
                value={p.note}
                onChange={(e) => update({ note: e.target.value })}
              />
            </div>
          ) : (
            <button type="button" className={linkButtonClass} onClick={() => update({ note: '' })}>
              + Add a note
            </button>
          )}
          {p.talkingPoints.length ? (
            <div>
              <p className="text-xs font-medium text-neutral-500">Bring up next time</p>
              <ul className="mt-1 space-y-1">
                {p.talkingPoints.map((t, i) => (
                  <li key={i}>
                    <label
                      className={`flex items-start gap-2 ${isOff(`tp:${i}`) ? 'line-through opacity-50' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={!isOff(`tp:${i}`)}
                        onChange={() => toggle(`tp:${i}`)}
                      />
                      {t}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {p.reminders.length ? (
            <div>
              <p className="text-xs font-medium text-neutral-500">Reminders</p>
              <ul className="mt-1 space-y-1">
                {p.reminders.map((r, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2">
                    <label
                      className={`flex items-start gap-2 ${isOff(`rem:${i}`) ? 'line-through opacity-50' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={!isOff(`rem:${i}`)}
                        onChange={() => toggle(`rem:${i}`)}
                      />
                      {r.title}
                    </label>
                    <input
                      type="date"
                      aria-label={`Due day for ${r.title}`}
                      className={`${inputClass} !w-auto !py-1`}
                      value={r.dueOn}
                      onChange={(e) =>
                        update({
                          reminders: p.reminders.map((x, j) =>
                            j === i ? { ...x, dueOn: e.target.value } : x,
                          ),
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </li>
  );
}
