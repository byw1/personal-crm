'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { ZipError, type KnownField, type Sheet } from '@crm/core/imports';
import {
  IMPORT_FORMAT_LABELS,
  combineContacts,
  type ImportFormat,
  type ImportedContact,
} from '@crm/core/shared';
import { previewImportAction, runImportAction, type ImportOutcome } from '@/server/data-actions';
import type { ImportRow } from '@/server/model/imports';
import { readImportFile } from '@/lib/import-file';
import { ColumnMatcher } from './column-matcher';
import { buttonClass, inputClass, linkButtonClass, quietButtonClass } from './ui';

type Opt = { id: string; name: string };
type Action = ImportRow['action'];

const HOW_TO: { title: string; steps: string }[] = [
  {
    title: 'Apple Contacts (Mac)',
    steps:
      'Open Contacts, click All Contacts, press ⌘A to select everyone, then File → Export → Export vCard… Choose the .vcf file above.',
  },
  {
    title: 'Apple Contacts (iCloud)',
    steps:
      'On icloud.com/contacts, select all, click the share button, then Export vCard. Choose the .vcf file above.',
  },
  {
    title: 'Google Contacts',
    steps:
      'On contacts.google.com, click Export in the sidebar, pick “Google CSV”, and choose the .csv file above.',
  },
  {
    title: 'LinkedIn',
    steps:
      'LinkedIn → Settings → Data privacy → Get a copy of your data → Connections. LinkedIn emails a link; choose the .zip (or the Connections.csv in it) above. LinkedIn only includes emails people chose to share.',
  },
  {
    title: 'Another CRM or a spreadsheet',
    steps:
      'Export your contacts as CSV or Excel from HubSpot, Pipedrive, Airtable, Notion or anything else. You’ll match its columns to ours next. A second file with your calls, meetings and notes works too: import the people first.',
  },
];

const DEFAULT_TAG: Record<ImportFormat, string> = {
  vcard: 'From Apple Contacts',
  google: 'From Google',
  linkedin: 'From LinkedIn',
  csv: 'Imported',
};

const PAGE = 200;

/** Pick a file, review who comes in, import. The file is read here, in the browser. */
export function ImportFlow({ circles, fields }: { circles: Opt[]; fields: KnownField[] }) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [format, setFormat] = useState<ImportFormat | null>(null);
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [matching, setMatching] = useState(false);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [actions, setActions] = useState<Action[]>([]);
  const [notes, setNotes] = useState<{ skipped: number; combined: number }>({
    skipped: 0,
    combined: 0,
  });
  const [tag, setTag] = useState('');
  const [circleId, setCircleId] = useState('');
  const [filter, setFilter] = useState<'all' | Action>('all');
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<ImportOutcome, { ok: true }> | null>(null);
  const [pending, start] = useTransition();

  const reset = () => {
    setSheets(null);
    setMatching(false);
    setRows(null);
    setFileName(null);
    setFormat(null);
    setDone(null);
    setError(null);
  };

  async function onFile(file: File) {
    reset();
    setFileName(file.name);
    try {
      const read = await readImportFile(file);
      if (read.kind === 'whatsapp') {
        setError('That’s a WhatsApp chat. Import it on the WhatsApp tab above.');
        return;
      }
      setSheets(read.sheets);
      if (read.kind === 'table') setMatching(true);
      else preview(read.parsed.contacts, read.parsed.format, read.parsed.skipped);
    } catch (err) {
      setError(
        err instanceof ZipError
          ? err.message
          : 'That file couldn’t be read. Export a .vcf, .csv or .xlsx and try again.',
      );
    }
  }

  function preview(found: ImportedContact[], as: ImportFormat, skipped: number) {
    setError(null);
    const contacts = combineContacts(found);
    if (contacts.length === 0) {
      setError('No contacts with a name or email were found in that file.');
      return;
    }
    start(async () => {
      try {
        const plan = await previewImportAction(contacts);
        setFormat(as);
        setRows(plan);
        setMatching(false);
        setActions(plan.map((r) => r.action));
        setNotes({ skipped, combined: found.length - contacts.length });
        setTag(DEFAULT_TAG[as]);
        setFilter('all');
        setShown(PAGE);
      } catch (e) {
        setError((e as Error).message || 'Something went wrong reading that file.');
      }
    });
  }

  const counts = useMemo(() => {
    const c = { new: 0, merge: 0, skip: 0 };
    for (const a of actions) c[a]++;
    return c;
  }, [actions]);

  function setAll(from: Action | 'all', to: Action) {
    setActions((prev) =>
      prev.map((a, i) => {
        if (from !== 'all' && a !== from) return a;
        if (to === 'merge' && !rows![i]!.match) return a;
        return to;
      }),
    );
  }

  function runImport() {
    if (!rows || !format) return;
    const items = rows
      .map((r, i) => ({ r, a: actions[i]! }))
      .filter(({ a }) => a !== 'skip')
      .map(({ r, a }) => ({ contact: r.contact, mergeIntoId: a === 'merge' ? r.match!.id : null }));
    setError(null);
    start(async () => {
      const res = await runImportAction({
        format,
        items,
        tag: tag.trim() || null,
        circleId: circleId || null,
      });
      if (res.ok) setDone(res);
      else setError(res.error);
    });
  }

  if (done) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 dark:border-emerald-900 dark:bg-emerald-950/40">
        <p className="font-medium">
          Added {done.created} {done.created === 1 ? 'person' : 'people'}
          {done.updated ? ` and filled in ${done.updated} you already had` : ''}.
        </p>
        {done.jobChanges ? (
          <p className="mt-1 text-sm">
            {done.jobChanges} {done.jobChanges === 1 ? 'person seems' : 'people seem'} to have
            changed jobs.{' '}
            <Link href="/suggestions#job_change" className="font-medium underline">
              Review job changes
            </Link>
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={done.tagId ? `/people?tag=${done.tagId}` : '/people'} className={buttonClass}>
            See them
          </Link>
          <Link href="/people/duplicates" className={quietButtonClass}>
            Check for duplicates
          </Link>
          <button type="button" onClick={reset} className={quietButtonClass}>
            Import another file
          </button>
        </div>
        <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400">
          Tip: on the people list, tick several people to put them in a circle or tag them at once.
        </p>
      </div>
    );
  }

  if (matching && sheets) {
    return (
      <div className="space-y-4">
        <ColumnMatcher
          fileName={fileName ?? ''}
          sheets={sheets}
          known={fields}
          pending={pending}
          onContacts={(contacts, skipped) => preview(contacts, 'csv', skipped)}
          onReset={reset}
        />
        {error ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (!rows) {
    return (
      <div className="space-y-6">
        <label
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-neutral-300 p-10 text-center hover:border-neutral-500 dark:border-neutral-700 ${pending ? 'opacity-60' : ''}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) void onFile(f);
          }}
        >
          <span className="font-medium">
            {pending ? 'Reading…' : 'Choose a .vcf, .csv or .xlsx file'}
          </span>
          <span className="mt-1 text-sm text-neutral-500">or drop it here</span>
          <input
            type="file"
            accept=".vcf,.vcard,.csv,.tsv,.xlsx,.zip,text/vcard,text/csv"
            className="sr-only"
            disabled={pending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
              e.target.value = '';
            }}
          />
        </label>
        {error ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {HOW_TO.map((h) => (
            <div
              key={h.title}
              className="rounded-xl border border-neutral-200 bg-white p-4 text-sm dark:border-neutral-800 dark:bg-neutral-900"
            >
              <p className="font-medium">{h.title}</p>
              <p className="mt-1 text-neutral-600 dark:text-neutral-400">{h.steps}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const visible = rows
    .map((r, i) => ({ r, i }))
    .filter(({ i }) => filter === 'all' || actions[i] === filter);
  const total = counts.new + counts.merge;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm">
          <span className="font-medium">{fileName}</span>{' '}
          <span className="text-neutral-500">
            · {IMPORT_FORMAT_LABELS[format!]} · {rows.length} contacts
            {notes.combined ? ` · ${notes.combined} repeats folded together` : ''}
            {notes.skipped ? ` · ${notes.skipped} with no name skipped` : ''}
          </span>
        </p>
        <span className="flex gap-3">
          {sheets?.length ? (
            <button
              type="button"
              onClick={() => {
                setRows(null);
                setMatching(true);
              }}
              className={linkButtonClass}
            >
              Match the columns
            </button>
          ) : null}
          <button type="button" onClick={reset} className={linkButtonClass}>
            Choose a different file
          </button>
        </span>
      </div>

      <div className="flex flex-wrap gap-1 text-xs">
        {(
          [
            ['all', `All ${rows.length}`],
            ['new', `New ${counts.new}`],
            ['merge', `Fill in existing ${counts.merge}`],
            ['skip', `Skip ${counts.skip}`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setFilter(k);
              setShown(PAGE);
            }}
            className={`rounded-md px-2 py-1 ${filter === k ? 'bg-neutral-200 font-medium dark:bg-neutral-800' : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900'}`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto flex gap-2">
          <button type="button" className={linkButtonClass} onClick={() => setAll('all', 'skip')}>
            Skip all
          </button>
          <button
            type="button"
            className={linkButtonClass}
            onClick={() => setActions(rows.map((r) => (r.action === 'skip' ? 'new' : r.action)))}
          >
            Reset choices
          </button>
        </span>
      </div>

      <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
        {visible.slice(0, shown).map(({ r, i }) => {
          const c = r.contact;
          const a = actions[i]!;
          return (
            <li
              key={i}
              className={`flex items-center gap-3 px-4 py-2.5 ${a === 'skip' ? 'opacity-50' : ''}`}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {[c.firstName, c.lastName].filter(Boolean).join(' ')}
                  {c.company ? (
                    <span className="font-normal text-neutral-500">
                      {' '}
                      · {c.title ? `${c.title} at ` : ''}
                      {c.company}
                    </span>
                  ) : null}
                </p>
                <p className="truncate text-xs text-neutral-500">
                  {[c.emails[0]?.value, c.phones[0]?.value, c.links[0]?.value, c.city]
                    .filter(Boolean)
                    .join(' · ') || 'No details'}
                  {r.match ? (
                    <span className="text-amber-700 dark:text-amber-400">
                      {' '}
                      · {r.match.why === 'detail' ? 'Already have' : 'Same name as'}{' '}
                      <Link href={`/people/${r.match.id}`} target="_blank" className="underline">
                        {r.match.name}
                      </Link>
                    </span>
                  ) : null}
                </p>
              </div>
              <select
                aria-label={`What to do with ${c.firstName}`}
                value={a}
                onChange={(e) =>
                  setActions((prev) =>
                    prev.map((x, j) => (j === i ? (e.target.value as Action) : x)),
                  )
                }
                className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
              >
                <option value="new">Add as new</option>
                {r.match ? (
                  <option value="merge">Fill in {r.match.name.split(' ')[0]}</option>
                ) : null}
                <option value="skip">Skip</option>
              </select>
            </li>
          );
        })}
      </ul>
      {visible.length > shown ? (
        <button
          type="button"
          className={linkButtonClass}
          onClick={() => setShown((n) => n + PAGE * 5)}
        >
          Show more ({visible.length - shown} left)
        </button>
      ) : null}

      <div className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium">Tag everyone in this import</span>
          <input
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            className={`${inputClass} mt-1`}
            placeholder="No tag"
          />
          <span className="mt-1 block text-xs text-neutral-500">
            Makes the batch easy to find and sort later.
          </span>
        </label>
        <label className="block text-sm">
          <span className="font-medium">Put new people in a circle</span>
          <select
            value={circleId}
            onChange={(e) => setCircleId(e.target.value)}
            className={`${inputClass} mt-1`}
          >
            <option value="">No circle (decide later)</option>
            {circles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-neutral-500">
            Most people pick circles one by one later.
          </span>
        </label>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={pending || total === 0}
          onClick={runImport}
          className={buttonClass}
        >
          {pending ? 'Importing…' : `Import ${total} ${total === 1 ? 'person' : 'people'}`}
        </button>
        <span className="text-sm text-neutral-500">
          {counts.new} new{counts.merge ? `, ${counts.merge} filled in` : ''}
          {counts.skip ? `, ${counts.skip} skipped` : ''}
        </span>
      </div>
    </div>
  );
}
