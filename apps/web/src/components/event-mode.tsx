'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import {
  addEventPersonAction,
  endEventAction,
  removeEventPersonAction,
  resumeEventAction,
  startEventAction,
} from '@/server/intake-actions';
import { ScanButton } from './scan';
import { UndoButton } from './shell/toast';
import {
  Label,
  Spinner,
  accentButtonClass,
  inputClass,
  linkButtonClass,
  quietButtonClass,
} from './ui';

/** Name an event and switch event mode on. */
export function StartEventForm({ suggestion }: { suggestion?: string }) {
  const router = useRouter();
  const [name, setName] = useState(suggestion ?? '');
  const [followUps, setFollowUps] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await startEventAction(name, followUps);
          if (!res.ok) setError(res.error);
          else router.refresh();
        });
      }}
    >
      <Label text="Event name">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Config 2026"
          className={inputClass}
          maxLength={80}
          required
        />
      </Label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={followUps}
          onChange={(e) => setFollowUps(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-accent-600"
        />
        <span>
          <span className="font-medium">Plan follow-ups for everyone I meet</span>
          <span className="block text-neutral-500">
            Tomorrow morning you get a batch of thank-you drafts, then a check-in in 3 weeks and
            coffee in 2 months.
          </span>
        </span>
      </label>
      {error ? (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className={accentButtonClass}>
        {pending ? <Spinner /> : null} Start event mode
      </button>
    </form>
  );
}

const EMPTY = { firstName: '', lastName: '', company: '', words: '' };
type Extra = {
  title: string | null;
  email: string | null;
  phone: string | null;
  link: string | null;
};
const NO_EXTRA: Extra = { title: null, email: null, phone: null, link: null };

/**
 * Rapid add: a name and a few words, Enter, next. A scan fills the fields
 * (and keeps email, phone and LinkedIn from the card).
 */
export function EventQuickAdd({ eventId, ai }: { eventId: string; ai: boolean }) {
  const router = useRouter();
  const [f, setF] = useState(EMPTY);
  const [extra, setExtra] = useState<Extra>(NO_EXTRA);
  const [error, setError] = useState<string | null>(null);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);
  const [pending, start] = useTransition();
  const first = useRef<HTMLInputElement>(null);
  const words = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const extras = [extra.email, extra.phone, extra.link].filter(Boolean);

  return (
    <div className="space-y-3">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const res = await addEventPersonAction(eventId, { ...f, ...extra });
            if (!res.ok) {
              setError(res.error);
              return;
            }
            setAdded({
              id: res.value.id,
              name: [f.firstName, f.lastName].filter(Boolean).join(' '),
            });
            setF(EMPTY);
            setExtra(NO_EXTRA);
            setScanNote(null);
            router.refresh();
            first.current?.focus();
          });
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <ScanButton
            ai={ai}
            className={quietButtonClass}
            label="Scan badge"
            onResult={(o) => {
              if (!o.ok) {
                setScanNote(o.error);
                return;
              }
              const r = o.reading;
              setF((x) => ({
                firstName: r.firstName || x.firstName,
                lastName: r.lastName ?? x.lastName,
                company: r.company ?? x.company,
                words: x.words || r.note || '',
              }));
              setExtra({ title: r.title, email: r.email, phone: r.phone, link: r.link });
              setScanNote(null);
              words.current?.focus();
            }}
          />
          <span className="text-sm text-neutral-500">or type it:</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Label text="First name">
            <input
              ref={first}
              value={f.firstName}
              onChange={set('firstName')}
              required
              autoFocus
              autoComplete="off"
              className={inputClass}
            />
          </Label>
          <Label text="Last name">
            <input
              value={f.lastName}
              onChange={set('lastName')}
              autoComplete="off"
              className={inputClass}
            />
          </Label>
          <Label text="Company">
            <input
              value={f.company}
              onChange={set('company')}
              autoComplete="off"
              className={inputClass}
            />
          </Label>
        </div>
        <Label text="A few words to remember them by">
          <input
            ref={words}
            value={f.words}
            onChange={set('words')}
            placeholder="Climbing, moving to Austin, wants intro to Sam"
            autoComplete="off"
            className={inputClass}
          />
        </Label>
        {extras.length ? (
          <p className="text-sm text-neutral-500">Also from the scan: {extras.join(' · ')}</p>
        ) : null}
        {scanNote ? <p className="text-sm text-neutral-500">{scanNote}</p> : null}
        {error ? (
          <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={pending} className={accentButtonClass}>
          {pending ? <Spinner /> : null} Add and next
        </button>
      </form>
      {added ? (
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Added{' '}
            <Link
              href={`/people/${added.id}`}
              className="font-medium underline-offset-2 hover:underline"
            >
              {added.name}
            </Link>
            .
          </span>
          <UndoButton
            action={async () => {
              const r = await removeEventPersonAction(added.id);
              setAdded(null);
              router.refresh();
              return r;
            }}
            className={linkButtonClass}
          >
            Remove
          </UndoButton>
        </p>
      ) : null}
    </div>
  );
}

export function EndEventButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className={quietButtonClass}
      onClick={() =>
        start(async () => {
          await endEventAction(id);
          router.refresh();
        })
      }
    >
      End event
    </button>
  );
}

export function ResumeEventButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className={linkButtonClass}
      onClick={() =>
        start(async () => {
          await resumeEventAction(id);
          router.refresh();
        })
      }
    >
      Resume
    </button>
  );
}
