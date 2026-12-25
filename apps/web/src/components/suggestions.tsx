'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import type { ImportedContact } from '@crm/core/shared';
import {
  acceptSuggestionAction,
  dismissSuggestionAction,
  resolveAllAction,
  saveSyncSettingsAction,
} from '@/server/sync-actions';
import type { MeetingPayload, SuggestionKind, SyncSettings } from '@/server/model/sync';
import type { JobChangePayload } from '@/server/model/job-radar';
import { UndoButton } from './shell/toast';
import { ErrorText, SubmitButton } from './forms';
import { buttonClass, inputClass, quietButtonClass } from './ui';

/** Cards for the review queue on /suggestions. */

export interface SuggestionView {
  id: string;
  source: string;
  kind: SuggestionKind;
  personId: string | null;
  personName: string | null;
  payload: ImportedContact & { sameNameOnly?: boolean } & Partial<MeetingPayload> &
    Partial<JobChangePayload>;
}

const small = `${quietButtonClass} !px-2.5 !py-1 !text-xs`;
const primary = `${buttonClass} !px-2.5 !py-1 !text-xs`;
const chip = (on: boolean) =>
  `inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
    on
      ? 'border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900'
      : 'border-neutral-300 text-neutral-500 line-through dark:border-neutral-700'
  }`;

function name(c: ImportedContact) {
  return [c.firstName, c.lastName].filter(Boolean).join(' ');
}

/** "2 emails, a phone, works at Acme, birthday" */
function detailLines(c: ImportedContact): string[] {
  const out: string[] = [];
  for (const e of c.emails) out.push(e.value);
  for (const p of c.phones) out.push(p.value);
  for (const l of c.links) out.push(l.value);
  for (const a of c.addresses) out.push(a.value);
  if (c.company) out.push(c.title ? `${c.title} at ${c.company}` : `Works at ${c.company}`);
  if (c.city) out.push(`Lives in ${[c.city, c.region, c.country].filter(Boolean).join(', ')}`);
  if (c.birthday)
    out.push(
      `Birthday ${new Date(2000, c.birthday.month - 1, c.birthday.day).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
      })}${c.birthday.year ? `, ${c.birthday.year}` : ''}`,
    );
  if (c.nickname) out.push(`Goes by ${c.nickname}`);
  return out;
}

function Details({ c }: { c: ImportedContact }) {
  const lines = detailLines(c);
  if (!lines.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-neutral-500">
      {lines.slice(0, 6).map((l, i) => (
        <li key={i} className="truncate">
          {l}
        </li>
      ))}
      {lines.length > 6 ? <li>and {lines.length - 6} more</li> : null}
    </ul>
  );
}

function when(iso: string | undefined) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function SuggestionCard({ s }: { s: SuggestionView }) {
  const p = s.payload;
  const people = p.people ?? [];
  const [chosen, setChosen] = useState<string[]>(people.map((x) => x.id));
  const dismiss = (
    <UndoButton action={() => dismissSuggestionAction(s.id)} className={small}>
      Dismiss
    </UndoButton>
  );

  if (s.kind === 'transcript') {
    const t = s.payload as unknown as {
      title?: string;
      from?: string | null;
      start?: string | null;
    };
    return (
      <li data-nav-item className="flex flex-wrap items-start justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="font-medium">{t.title ?? 'Meeting notes'}</p>
          <p className="text-xs text-neutral-500">
            {[t.from, when(t.start ?? undefined), people.map((x) => x.name).join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Link href={`/debrief?meeting=${s.id}`} className={primary}>
            Sort it out
          </Link>
          {dismiss}
        </div>
      </li>
    );
  }
  if (s.kind === 'job_change') return <JobChangeCard s={s} dismiss={dismiss} />;

  if (s.kind === 'meeting') {
    return (
      <li data-nav-item className="flex flex-wrap items-start justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="font-medium">{p.title}</p>
          <p className="text-xs text-neutral-500">
            {when(p.start)}
            {p.location ? ` · ${p.location}` : ''}
            {p.others ? ` · ${p.others} other${p.others === 1 ? '' : 's'}` : ''}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {people.map((x) => {
              const on = chosen.includes(x.id);
              return (
                <button
                  key={x.id}
                  type="button"
                  className={chip(on)}
                  aria-pressed={on}
                  title={on ? 'Leave them out' : 'Include them'}
                  onClick={() =>
                    setChosen((c) => (on ? c.filter((i) => i !== x.id) : [...c, x.id]))
                  }
                >
                  {x.name}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <UndoButton action={() => acceptSuggestionAction(s.id, chosen)} className={primary}>
            {p.kind === 'video' ? 'Log video call' : 'Log as met'}
          </UndoButton>
          <Link href={`/debrief?meeting=${s.id}`} className={small}>
            Debrief
          </Link>
          {dismiss}
        </div>
      </li>
    );
  }

  return (
    <li data-nav-item className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        {s.kind === 'contact_new' ? (
          <p className="font-medium">{name(p)}</p>
        ) : (
          <p className="font-medium">
            {s.personId ? (
              <Link href={`/people/${s.personId}`} className="hover:underline">
                {s.personName}
              </Link>
            ) : (
              s.personName
            )}
            {p.sameNameOnly ? (
              <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">
                Same name only. Is this them?
              </span>
            ) : null}
          </p>
        )}
        <Details c={p} />
        {s.source === 'google-contacts' ? (
          <p className="mt-1 text-xs text-neutral-500">From Google Contacts</p>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2">
        <UndoButton action={() => acceptSuggestionAction(s.id)} className={primary}>
          {s.kind === 'contact_new' ? 'Add' : 'Fill in'}
        </UndoButton>
        {dismiss}
      </div>
    </li>
  );
}

function JobChangeCard({ s, dismiss }: { s: SuggestionView; dismiss: React.ReactNode }) {
  const p = s.payload;
  const [congrats, setCongrats] = useState(true);
  return (
    <li data-nav-item className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="font-medium">
          {s.personId ? (
            <Link href={`/people/${s.personId}`} className="hover:underline">
              {s.personName}
            </Link>
          ) : (
            s.personName
          )}
          <span className="font-normal text-neutral-500">
            {' '}
            {p.previousCompany ? (
              <>
                {p.previousCompany} →{' '}
                <span className="text-neutral-900 dark:text-neutral-100">{p.company}</span>
              </>
            ) : (
              <>works at {p.company}</>
            )}
          </span>
        </p>
        {p.title ? <p className="text-sm">{p.title}</p> : null}
        <p className="mt-0.5 text-xs text-neutral-500">
          {p.evidence}
          {p.seenAt
            ? ` · ${new Date(p.seenAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
            : ''}
          {p.email ? ` · adds ${p.email}` : ''}
        </p>
        <label className="mt-1.5 flex items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={congrats}
            onChange={(e) => setCongrats(e.target.checked)}
          />
          Add “congratulate them” to talk about next time
        </label>
      </div>
      <div className="flex shrink-0 gap-2">
        <UndoButton
          action={() => acceptSuggestionAction(s.id, undefined, { congrats })}
          className={primary}
        >
          Update job
        </UndoButton>
        {dismiss}
      </div>
    </li>
  );
}

export function BulkButtons({ kind, count }: { kind: SuggestionKind; count: number }) {
  if (count < 2) return null;
  const label =
    kind === 'meeting'
      ? 'Log all'
      : kind === 'job_change'
        ? 'Update all'
        : kind === 'contact_new'
          ? 'Add all'
          : 'Fill in all';
  return (
    <div className="flex gap-2">
      {kind === 'transcript' ? null : (
        <UndoButton action={() => resolveAllAction(kind, 'accept')} className={small}>
          {label} {count}
        </UndoButton>
      )}
      <UndoButton action={() => resolveAllAction(kind, 'dismiss')} className={small}>
        Dismiss all
      </UndoButton>
    </div>
  );
}

export function SyncSettingsForm({ settings }: { settings: SyncSettings }) {
  const [state, run] = useActionState(saveSyncSettingsAction, undefined);
  return (
    <form action={run} className="space-y-3 text-sm">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          name="autoLogMeetings"
          defaultChecked={settings.autoLogMeetings}
          className="mt-0.5"
        />
        <span>
          Log meetings by myself
          <span className="block text-xs text-neutral-500">
            Past calendar meetings with people here are logged as “Met” without asking. Off: they
            wait here for you.
          </span>
        </span>
      </label>
      <label className="flex items-center gap-2">
        <span>Skip meetings with more than</span>
        <input
          type="number"
          name="maxAttendees"
          min={2}
          max={200}
          defaultValue={settings.maxAttendees}
          className={`${inputClass} !w-20`}
        />
        <span>people</span>
      </label>
      <SubmitButton quiet pendingText="Saving…">
        Save
      </SubmitButton>
      <ErrorText state={state} />
      {state?.ok ? <p className="text-sm text-emerald-700 dark:text-emerald-400">Saved.</p> : null}
    </form>
  );
}
