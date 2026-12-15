'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { initials, timeAgo } from '@crm/core/shared';
import type { PersonCard } from '@/server/people';
import { bulkEditAction } from '@/server/data-actions';
import type { BulkEdit } from '@/server/model/mutations';
import {
  Avatar,
  CircleBadge,
  HealthDot,
  inputClass,
  linkButtonClass,
  quietButtonClass,
} from './ui';

type Opt = { id: string; name: string };

/**
 * The people list, with tick boxes for changing many at once: tag, circle,
 * city, star, archive, export or trash.
 */
export function PeopleList({
  people,
  circles,
  tags,
  archived,
}: {
  people: PersonCard[];
  circles: Opt[];
  tags: Opt[];
  archived: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<null | 'tag' | 'untag' | 'circle' | 'city'>(null);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const selecting = selected.size > 0;
  const allOn = people.length > 0 && people.every((p) => selected.has(p.id));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function apply(edit: BulkEdit, verb: string) {
    const ids = [...selected];
    setMessage(null);
    start(async () => {
      const res = await bulkEditAction(ids, edit);
      if (!res.ok) {
        setMessage(res.error);
        return;
      }
      setMessage(`${verb} ${res.count} ${res.count === 1 ? 'person' : 'people'}.`);
      setPanel(null);
      setValue('');
      if (edit.kind === 'trash' || edit.kind === 'archive') setSelected(new Set());
    });
  }

  const n = selected.size;
  const exportHref = (format: string) =>
    `/api/export?format=${format}&ids=${[...selected].join(',')}`;

  return (
    <>
      <div className="mb-2 flex min-h-8 flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2 px-1 text-neutral-500">
          <input
            type="checkbox"
            checked={allOn}
            aria-label="Select everyone shown"
            onChange={() => setSelected(allOn ? new Set() : new Set(people.map((p) => p.id)))}
          />
          {selecting ? `${n} selected` : 'Select'}
        </label>
        {selecting ? (
          <div className="flex flex-wrap items-center gap-1">
            <BulkButton onClick={() => setPanel(panel === 'tag' ? null : 'tag')}>
              Add tag
            </BulkButton>
            {tags.length ? (
              <BulkButton onClick={() => setPanel(panel === 'untag' ? null : 'untag')}>
                Remove tag
              </BulkButton>
            ) : null}
            <BulkButton onClick={() => setPanel(panel === 'circle' ? null : 'circle')}>
              Circle
            </BulkButton>
            <BulkButton onClick={() => setPanel(panel === 'city' ? null : 'city')}>City</BulkButton>
            <BulkButton onClick={() => apply({ kind: 'star', value: true }, 'Starred')}>
              Star
            </BulkButton>
            <BulkButton onClick={() => apply({ kind: 'star', value: false }, 'Unstarred')}>
              Unstar
            </BulkButton>
            <BulkButton
              onClick={() =>
                apply({ kind: 'archive', value: !archived }, archived ? 'Unarchived' : 'Archived')
              }
            >
              {archived ? 'Unarchive' : 'Archive'}
            </BulkButton>
            <a href={exportHref('csv')} className={chip}>
              Export CSV
            </a>
            <a href={exportHref('vcard')} className={chip}>
              Export vCard
            </a>
            <BulkButton
              danger
              onClick={() => {
                if (confirm(`Move ${n} ${n === 1 ? 'person' : 'people'} to the trash?`))
                  apply({ kind: 'trash' }, 'Moved to the trash:');
              }}
            >
              Trash
            </BulkButton>
            <button
              type="button"
              className={linkButtonClass}
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
          </div>
        ) : null}
        {pending ? <span className="text-neutral-500 dark:text-neutral-400">Saving…</span> : null}
        {message && !pending ? <span className="text-neutral-500">{message}</span> : null}
      </div>

      {selecting && panel ? (
        <form
          className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
          onSubmit={(e) => {
            e.preventDefault();
            if (panel === 'tag') apply({ kind: 'addTag', tag: value }, 'Tagged');
            if (panel === 'untag') apply({ kind: 'removeTag', tag: value }, 'Untagged');
            if (panel === 'circle')
              apply({ kind: 'setCircle', circleId: value || null }, 'Updated');
            if (panel === 'city') apply({ kind: 'setCity', city: value || null }, 'Updated');
          }}
        >
          {panel === 'tag' ? (
            <>
              <input
                autoFocus
                list="bulk-tags"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="Tag name, new or existing"
                className={`${inputClass} max-w-xs`}
              />
              <datalist id="bulk-tags">
                {tags.map((t) => (
                  <option key={t.id} value={t.name} />
                ))}
              </datalist>
            </>
          ) : panel === 'untag' ? (
            <select
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className={`${inputClass} max-w-xs`}
            >
              <option value="">Pick a tag</option>
              {tags.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          ) : panel === 'circle' ? (
            <select
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className={`${inputClass} max-w-xs`}
            >
              <option value="">No circle</option>
              {circles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="City (empty clears it)"
              className={`${inputClass} max-w-xs`}
            />
          )}
          <button
            type="submit"
            disabled={pending || ((panel === 'tag' || panel === 'untag') && !value.trim())}
            className={quietButtonClass}
          >
            Apply to {n}
          </button>
        </form>
      ) : null}

      <ul className="-mx-4 divide-y divide-neutral-200 overflow-hidden border-y border-neutral-200 bg-white sm:mx-0 sm:rounded-xl sm:border dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
        {people.map((p) => (
          <li
            key={p.id}
            className={`flex items-center ${selected.has(p.id) ? 'bg-neutral-50 dark:bg-neutral-800/50' : ''}`}
          >
            <label className="flex cursor-pointer self-stretch items-center pl-4 pr-1">
              <input
                type="checkbox"
                checked={selected.has(p.id)}
                onChange={() => toggle(p.id)}
                aria-label={`Select ${p.name}`}
              />
            </label>
            <Link
              href={`/people/${p.id}`}
              data-nav-item
              className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 hover:bg-neutral-50 focus:bg-neutral-50 dark:hover:bg-neutral-800/50 dark:focus:bg-neutral-800/50"
            >
              <Avatar initials={initials(p)} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{p.name}</span>
                  {p.starred ? <span aria-label="Starred">★</span> : null}
                  <HealthDot health={p.health} />
                </div>
                <p className="truncate text-sm text-neutral-500">
                  {[
                    p.title && p.company
                      ? `${p.title} at ${p.company.name}`
                      : (p.company?.name ?? p.title),
                    p.city,
                  ]
                    .filter(Boolean)
                    .join(' · ') ||
                    p.summary ||
                    ' '}
                </p>
              </div>
              <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                <CircleBadge circle={p.circle} />
                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                  {p.lastTouchAt ? timeAgo(p.lastTouchAt) : 'No touches yet'}
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

const chip =
  'rounded-md border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800';

function BulkButton({
  children,
  onClick,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${chip} ${danger ? 'text-red-600 dark:text-red-400' : ''}`}
    >
      {children}
    </button>
  );
}
