'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { combineContacts, parseVCards, readShare, type ReadShare } from '@crm/core/shared';
import { createNoteAction } from '@/server/actions';
import { previewImportAction, runImportAction } from '@/server/data-actions';
import type { ImportRow } from '@/server/model/imports';
import { PersonPicker } from './person-picker';
import {
  EmptyState,
  PageHeader,
  Skeleton,
  accentButtonClass,
  inputClass,
  quietButtonClass,
} from './ui';

/** Same names as in public/sw.js, which puts it there. */
const SHARED = 'shared-v1';
const SHARED_KEY = '/shared-latest';

interface Shared {
  title: string;
  text: string;
  url: string;
  contacts: string;
}

async function takeLatest(): Promise<Shared | null> {
  if (!('caches' in window)) return null;
  const hit = await (await caches.open(SHARED)).match(SHARED_KEY);
  return hit ? ((await hit.json()) as Shared) : null;
}
const forget = () => ('caches' in window ? caches.delete(SHARED) : Promise.resolve(false));

const PROBLEM = {
  big: 'That was too much to share at once. Export the contacts to a file and use Import instead.',
  read: 'That didn’t come through. Go back and share it again.',
};

type View =
  | { kind: 'loading' }
  | { kind: 'nothing' }
  | { kind: 'contacts'; rows: ImportRow[] }
  | { kind: 'text'; shared: ReadShare }
  | { kind: 'done'; text: string; href: string; open: string }
  | { kind: 'problem'; text: string };

/** Decide what the shared thing is and offer the one or two useful things to do with it. */
export function ShareInbox({ problem }: { problem?: keyof typeof PROBLEM }) {
  const [view, setView] = useState<View>(
    problem ? { kind: 'problem', text: PROBLEM[problem] } : { kind: 'loading' },
  );
  const router = useRouter();
  const started = useRef(false);

  useEffect(() => {
    if (problem || started.current) return;
    started.current = true;
    (async () => {
      const got = await takeLatest();
      if (!got) return setView({ kind: 'nothing' });
      if (got.contacts.trim()) {
        const contacts = combineContacts(parseVCards(got.contacts));
        if (contacts.length === 0) {
          await forget();
          return setView({ kind: 'problem', text: 'That contact has no name, email or phone.' });
        }
        return setView({ kind: 'contacts', rows: await previewImportAction(contacts) });
      }
      const shared = readShare(got);
      if (!shared.url && !shared.text && !shared.title) return setView({ kind: 'nothing' });
      if (shared.profile) {
        // Someone's profile: the capture page adds them, or says you have them.
        await forget();
        return router.replace(captureLink(shared));
      }
      setView({ kind: 'text', shared });
    })().catch(() =>
      setView({ kind: 'problem', text: 'The CRM couldn’t be reached. Reload to try again.' }),
    );
  }, [problem, router]);

  switch (view.kind) {
    case 'loading':
      return (
        <div role="status" aria-label="Reading what you shared" className="space-y-3">
          <Skeleton className="h-7 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
      );
    case 'problem':
      return (
        <>
          <PageHeader title="Shared to the CRM" />
          <p role="alert" className="text-sm">
            {view.text}
          </p>
        </>
      );
    case 'nothing':
      return (
        <>
          <PageHeader title="Shared to the CRM" />
          <EmptyState title="Nothing shared yet">
            On Android, open a contact or a web page, tap Share and pick the CRM. It shows up here.
          </EmptyState>
        </>
      );
    case 'done':
      return (
        <>
          <PageHeader title="Saved" />
          <p role="status" className="text-sm">
            {view.text}
          </p>
          <div className="mt-4 flex gap-2">
            <Link href={view.href} className={accentButtonClass}>
              {view.open}
            </Link>
            <Link href="/" className={quietButtonClass}>
              Today
            </Link>
          </div>
        </>
      );
    case 'contacts':
      return <SharedContacts rows={view.rows} onDone={setView} />;
    case 'text':
      return <SharedText shared={view.shared} onDone={setView} />;
  }
}

function captureLink(s: ReadShare): string {
  const q = new URLSearchParams();
  if (s.url) q.set('url', s.url);
  if (s.title) q.set('title', s.title.slice(0, 300));
  const text = s.profile ? (s.name ?? '') : s.text;
  if (text) q.set('text', text.slice(0, 2000));
  return `/capture?${q}`;
}

const SHOWN = 20;

function SharedContacts({ rows, onDone }: { rows: ImportRow[]; onDone: (v: View) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Fill in the person you have when it's surely them (the same
  // email or phone). The same name alone starts unticked.
  const [apart, setApart] = useState(
    () => new Set(rows.flatMap((r, i) => (r.match?.why === 'detail' ? [] : [i]))),
  );
  const one = rows.length === 1;
  const fills = (r: ImportRow, i: number) => !!r.match && !apart.has(i);

  const save = () =>
    start(async () => {
      try {
        const res = await runImportAction({
          format: 'vcard',
          items: rows.map((r, i) => ({
            contact: r.contact,
            mergeIntoId: fills(r, i) ? r.match!.id : null,
          })),
          tag: null,
          circleId: null,
        });
        if (!res.ok) return setError(res.error);
        await forget();
        const n = (k: number) => `${k} ${k === 1 ? 'person' : 'people'}`;
        const known = one && fills(rows[0]!, 0) ? rows[0]!.match! : null;
        const said = [
          res.created ? `Added ${n(res.created)}.` : '',
          res.updated ? `Filled in ${n(res.updated)} you already had.` : '',
        ].filter(Boolean);
        onDone({
          kind: 'done',
          text: said.join(' '),
          href: known
            ? `/people/${known.id}`
            : one
              ? `/people?q=${encodeURIComponent(nameOf(rows[0]!))}`
              : '/people',
          open: known ? `Open ${known.name}` : one ? `Find ${nameOf(rows[0]!)}` : 'See people',
        });
      } catch {
        setError('The CRM couldn’t be reached. Try again.');
      }
    });

  return (
    <>
      <PageHeader
        title={one ? `Add ${nameOf(rows[0]!)}?` : `Add ${rows.length} contacts?`}
        subtitle="Shared from your phone. Check it, then save."
      />
      <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
        {rows.slice(0, SHOWN).map((r, i) => (
          <li key={i} className="px-4 py-3 text-sm">
            <p className="font-medium">{nameOf(r)}</p>
            <p className="break-words text-neutral-600 dark:text-neutral-400">
              {[
                [r.contact.title, r.contact.company].filter(Boolean).join(' at '),
                ...r.contact.phones.map((d) => d.value),
                ...r.contact.emails.map((d) => d.value),
              ]
                .filter(Boolean)
                .join(' · ') || 'Only a name'}
            </p>
            {r.match ? (
              <label className="mt-2 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!apart.has(i)}
                  onChange={(e) => {
                    const next = new Set(apart);
                    if (e.target.checked) next.delete(i);
                    else next.add(i);
                    setApart(next);
                  }}
                />
                <span>
                  {r.match.why === 'detail' ? 'You already have' : 'Same person as'}{' '}
                  <Link href={`/people/${r.match.id}`} className="underline underline-offset-2">
                    {r.match.name}
                  </Link>
                  {': fill in what’s missing'}
                </span>
              </label>
            ) : null}
          </li>
        ))}
      </ul>
      {rows.length > SHOWN ? (
        <p className="mt-2 text-sm text-neutral-500">and {rows.length - SHOWN} more</p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={pending}
        onClick={save}
        className={`${accentButtonClass} mt-4`}
      >
        {pending ? 'Saving…' : 'Save'}
      </button>
    </>
  );
}

const nameOf = (r: ImportRow) =>
  [r.contact.firstName, r.contact.lastName].filter(Boolean).join(' ');

function SharedText({ shared, onDone }: { shared: ReadShare; onDone: (v: View) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const body = [...new Set([shared.title, shared.text, shared.url])].filter(Boolean).join('\n');
  return (
    <>
      <PageHeader title="Save to someone" subtitle="It goes on their page as a note." />
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const id = String(form.get('personId') ?? '');
          if (!id) return setError('Pick who it’s about.');
          start(async () => {
            try {
              const res = await createNoteAction(undefined, form);
              if (res?.error) return setError(res.error);
              await forget();
              onDone({
                kind: 'done',
                text: 'The note is on their page.',
                href: `/people/${id}`,
                open: 'Open their page',
              });
            } catch {
              setError('The CRM couldn’t be reached. Try again.');
            }
          });
        }}
      >
        <PersonPicker name="personId" label="Who it’s about" required />
        <textarea
          name="body"
          aria-label="Note"
          defaultValue={body}
          rows={5}
          className={inputClass}
        />
        {error ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <button disabled={pending} className={accentButtonClass}>
            {pending ? 'Saving…' : 'Save note'}
          </button>
          <Link href={captureLink(shared)} className={quietButtonClass}>
            Add a new person instead
          </Link>
        </div>
      </form>
    </>
  );
}
