'use client';

import { useMemo, useState, useTransition } from 'react';
import {
  COLUMN_FIELDS,
  columnFields,
  contactsFromColumns,
  dateCells,
  FIELD_KIND_LABELS,
  guessColumns,
  guessDateOrder,
  guessHistoryColumns,
  HISTORY_FIELDS,
  historyFromColumns,
  looksLikeHistory,
  type ColumnChoice,
  type DateOrder,
  type HistoryField,
  type HistoryItem,
  type ImportedContact,
  type KnownField,
  type Sheet,
} from '@crm/core/shared';
import { importHistoryAction, matchPeopleAction, type HistoryOutcome } from '@/server/data-actions';
import { localDateOrder } from '@/lib/day-order';
import { HistoryDone } from './history-done';
import { buttonClass, chipClass, inputClass, linkButtonClass, quietButtonClass } from './ui';

type Mode = 'people' | 'history';

/** Fields that can only come from one column: picking one again moves it. */
const REPEATS = new Set<string>([
  'skip',
  'extra',
  'newField',
  'email',
  'phone',
  'link',
  'address',
  'note',
  'tags',
  'howWeMet',
]);

const read = (s: Sheet) => {
  const [header = [], ...rows] = s.rows;
  // Rows can be longer than the header when a column has no name.
  const width = Math.max(header.length, ...rows.slice(0, 200).map((r) => r.length));
  return {
    header: Array.from({ length: width }, (_, i) => header[i]?.trim() || `Column ${i + 1}`),
    rows,
  };
};

function samples(rows: string[][], at: number): string {
  const out: string[] = [];
  for (const r of rows) {
    const v = r[at]?.trim();
    if (v && !out.includes(v)) out.push(v);
    if (out.length === 3) break;
  }
  return out.join(' · ');
}

/** Say what each column of a spreadsheet is, then carry on to the preview. */
export function ColumnMatcher({
  fileName,
  sheets,
  known,
  pending,
  onContacts,
  onReset,
}: {
  fileName: string;
  sheets: Sheet[];
  /** Custom fields already here. */
  known: KnownField[];
  pending: boolean;
  onContacts: (contacts: ImportedContact[], skipped: number) => void;
  onReset: () => void;
}) {
  const [at, setAt] = useState(0);
  const { header, rows } = useMemo(() => read(sheets[at]!), [sheets, at]);
  const first = (h: string[], r: string[][]): Mode =>
    looksLikeHistory(h, r) ? 'history' : 'people';
  const [mode, setMode] = useState<Mode>(() => first(header, rows));
  const [people, setPeople] = useState<ColumnChoice[]>(() => guessColumns(header, rows, known));
  const [history, setHistory] = useState<HistoryField[]>(() => guessHistoryColumns(header, rows));
  const [chosenOrder, setOrder] = useState<DateOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<{
    items: HistoryItem[];
    skipped: number;
    known: Set<string>;
    missing: string[];
  } | null>(null);
  const [done, setDone] = useState<Extract<HistoryOutcome, { ok: true }> | null>(null);
  const [addMissing, setAddMissing] = useState(false);
  const [busy, start] = useTransition();

  const fields: readonly (ColumnChoice | HistoryField)[] = mode === 'people' ? people : history;
  const labels: Record<string, string> = mode === 'people' ? COLUMN_FIELDS : HISTORY_FIELDS;
  const custom = useMemo(
    () => (mode === 'people' ? columnFields(header, rows, people, known) : []),
    [mode, header, rows, people, known],
  );
  const dates = useMemo(() => dateCells(rows, fields, custom), [rows, fields, custom]);
  const guessed = useMemo(() => guessDateOrder(dates), [dates]);
  const order = chosenOrder ?? guessed ?? localDateOrder();
  const askOrder = guessed === null && dates.some((d) => /^\d{1,2}[/.-]\d{1,2}/.test(d));

  function pickSheet(i: number) {
    const next = read(sheets[i]!);
    setAt(i);
    setMode(first(next.header, next.rows));
    setPeople(guessColumns(next.header, next.rows, known));
    setHistory(guessHistoryColumns(next.header, next.rows));
    setOrder(null);
    setPlan(null);
  }

  function setField(i: number, value: string) {
    setError(null);
    const move = <T extends string>(list: T[], rest: T) =>
      list.map((f, j) => (j === i ? (value as T) : f === value && !REPEATS.has(value) ? rest : f));
    if (mode === 'people') setPeople((l) => move(l, 'extra'));
    else setHistory((l) => move(l, 'skip'));
  }

  function next() {
    setError(null);
    if (mode === 'people') {
      if (!people.some((f) => ['fullName', 'firstName', 'lastName', 'email'].includes(f))) {
        setError('Pick which column has their name or email.');
        return;
      }
      const r = contactsFromColumns(header, rows, people, order, known);
      onContacts(r.contacts, r.skipped);
      return;
    }
    if (!history.some((f) => ['person', 'firstName', 'lastName', 'email', 'phone'].includes(f))) {
      setError('Pick which column says who it was with.');
      return;
    }
    if (!history.includes('date')) {
      setError('Pick which column has the date.');
      return;
    }
    const r = historyFromColumns(rows, history, order);
    if (!r.items.length) {
      setError('No row has both a person and a date that can be read.');
      return;
    }
    start(async () => {
      const key = (w: HistoryItem['who']) => JSON.stringify(w);
      const whos = [...new Map(r.items.map((i) => [key(i.who), i.who])).values()];
      const found = await matchPeopleAction(whos);
      const missing = whos.filter((_, i) => !found[i]);
      setPlan({
        ...r,
        known: new Set(whos.filter((_, i) => found[i]).map(key)),
        missing: [...new Set(missing.map((w) => w.name ?? w.email ?? w.phone ?? ''))],
      });
    });
  }

  if (done) return <HistoryDone result={done} onReset={onReset} />;

  if (plan) {
    const known = plan.items.filter((i) => plan.known.has(JSON.stringify(i.who))).length;
    const total = addMissing ? plan.items.length : known;
    return (
      <div className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4 text-sm dark:border-neutral-800 dark:bg-neutral-900">
        <p>
          <span className="font-medium">{known.toLocaleString()}</span> of{' '}
          {plan.items.length.toLocaleString()} rows are about people you have.
          {plan.skipped
            ? ` ${plan.skipped.toLocaleString()} more had no person, date or text and are left out.`
            : ''}
        </p>
        {plan.missing.length ? (
          <div>
            <p>
              {plan.missing.length} {plan.missing.length === 1 ? 'person isn’t' : 'people aren’t'}{' '}
              here yet:{' '}
              <span className="text-neutral-500">
                {plan.missing.slice(0, 12).join(', ')}
                {plan.missing.length > 12 ? ` and ${plan.missing.length - 12} more` : ''}
              </span>
            </p>
            <label className="mt-2 flex items-center gap-2">
              <input
                type="checkbox"
                checked={addMissing}
                onChange={(e) => setAddMissing(e.target.checked)}
              />
              Add them too
            </label>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={busy || total === 0}
            onClick={() =>
              start(async () => {
                const r = await importHistoryAction(plan.items, addMissing);
                if (r.ok) setDone(r);
                else setError(r.error);
              })
            }
          >
            {busy
              ? 'Importing…'
              : `Import ${total.toLocaleString()} ${total === 1 ? 'row' : 'rows'}`}
          </button>
          <button
            type="button"
            disabled={busy}
            className={quietButtonClass}
            onClick={() => setPlan(null)}
          >
            Back to the columns
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm">
          <span className="font-medium">{fileName}</span>{' '}
          <span className="text-neutral-500">· {rows.length.toLocaleString()} rows</span>
        </p>
        <button type="button" onClick={onReset} className={linkButtonClass}>
          Choose a different file
        </button>
      </div>

      {sheets.length > 1 ? (
        <label className="block text-sm">
          <span className="font-medium">Sheet</span>
          <select
            value={at}
            onChange={(e) => pickSheet(Number(e.target.value))}
            className={`${inputClass} mt-1`}
          >
            {sheets.map((s, i) => (
              <option key={i} value={i}>
                {s.name} ({s.rows.length - 1} rows)
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <fieldset className="flex flex-wrap items-center gap-2 text-sm">
        <legend className="mb-1 font-medium">Each row is</legend>
        {(
          [
            ['people', 'A person'],
            ['history', 'A call, meeting or note'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            className={chipClass(mode === m)}
            onClick={() => {
              setMode(m);
              setError(null);
            }}
          >
            {label}
          </button>
        ))}
      </fieldset>

      <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
        {header.map((h, i) => {
          const eg = samples(rows, i);
          return (
            <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate text-sm font-medium">{h}</p>
                <p className="truncate text-xs text-neutral-500">{eg || 'Empty'}</p>
                {fields[i] === 'newField' && custom[i] ? (
                  <p className="text-xs text-neutral-500">
                    Makes the field “{custom[i].name}” ({FIELD_KIND_LABELS[custom[i].kind]})
                  </p>
                ) : null}
              </div>
              <select
                aria-label={`What “${h}” is`}
                value={fields[i]}
                onChange={(e) => setField(i, e.target.value)}
                className={`${inputClass} !w-52 ${fields[i] === 'skip' ? 'text-neutral-500' : ''}`}
              >
                {Object.entries(labels).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
                {mode === 'people' && known.length ? (
                  <optgroup label="Your fields">
                    {known.map((f) => (
                      <option key={f.id} value={`field:${f.id}`}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </li>
          );
        })}
      </ul>

      {askOrder ? (
        <label className="block text-sm">
          <span className="font-medium">
            {dates.find((d) => /^\d{1,2}[/.-]\d{1,2}/.test(d))} is written
          </span>
          <select
            value={order}
            onChange={(e) => setOrder(e.target.value as DateOrder)}
            className={`${inputClass} mt-1`}
          >
            <option value="mdy">Month first</option>
            <option value="dmy">Day first</option>
          </select>
        </label>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={pending || busy} onClick={next} className={buttonClass}>
          {pending || busy ? 'Reading…' : 'Continue'}
        </button>
        <span className="text-sm text-neutral-500">Nothing is saved yet.</span>
      </div>
    </div>
  );
}
