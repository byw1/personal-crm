'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { activeMentionQuery, mentionToken } from '@crm/core/shared';
import { searchPeopleAndCompanies } from '@/server/actions';
import { inputClass } from './ui';

type Option = { kind: 'person' | 'company' | 'note'; id: string; name: string };

/**
 * A textarea for markdown notes where typing `@` and a few letters offers
 * people and companies; picking one inserts `@[Name](per_…)`. Arrow keys and
 * Enter pick, Escape closes. ⌘/Ctrl+Enter submits the form.
 */
export function MentionTextarea({
  name,
  defaultValue,
  placeholder,
  rows = 3,
  autoFocus,
  label,
}: {
  name: string;
  defaultValue?: string;
  placeholder?: string;
  rows?: number;
  autoFocus?: boolean;
  /** Accessible name; defaults to the placeholder. */
  label?: string;
}) {
  const uid = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<{ query: string; start: number } | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!query || query.query.length < 1) {
      setOptions([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const found = await searchPeopleAndCompanies(query.query);
      if (!cancelled) {
        setOptions(found.filter((o) => o.kind !== 'note'));
        setActive(0);
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  const update = () => {
    const el = ref.current;
    if (!el) return;
    setQuery(activeMentionQuery(el.value, el.selectionStart ?? el.value.length));
  };

  const pick = (o: Option) => {
    const el = ref.current;
    if (!el || !query) return;
    const caret = el.selectionStart ?? el.value.length;
    const token = `${mentionToken(o.name, o.id)} `;
    el.value = el.value.slice(0, query.start) + token + el.value.slice(caret);
    const pos = query.start + token.length;
    // Tell the form its text changed (drafts listen for this).
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.setSelectionRange(pos, pos);
    el.focus();
    setQuery(null);
    setOptions([]);
  };

  const open = options.length > 0 && query !== null;

  return (
    <div className="relative">
      <textarea
        ref={ref}
        name={name}
        rows={rows}
        autoFocus={autoFocus}
        defaultValue={defaultValue}
        placeholder={placeholder}
        aria-label={label ?? placeholder ?? 'Note'}
        aria-describedby={`${uid}-hint`}
        aria-controls={open ? `${uid}-list` : undefined}
        className={`${inputClass} resize-y`}
        onInput={update}
        onClick={update}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
            return;
          }
          if (!open) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a - 1 + options.length) % options.length);
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            pick(options[active]!);
          } else if (e.key === 'Escape') {
            setQuery(null);
          }
        }}
        aria-autocomplete="list"
      />
      {/* A textarea can't point at the active option, so say it out loud instead. */}
      <span className="sr-only" aria-live="polite">
        {open && options[active]
          ? `${options[active].name}, ${active + 1} of ${options.length}. Enter to insert.`
          : ''}
      </span>
      {open ? (
        <ul
          id={`${uid}-list`}
          aria-label="Mention"
          role="listbox"
          className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-md border border-neutral-200 bg-white py-1 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
        >
          {options.map((o, i) => (
            <li
              key={o.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              className={`flex cursor-pointer items-center justify-between px-3 py-1.5 ${
                i === active ? 'bg-neutral-100 dark:bg-neutral-800' : ''
              }`}
            >
              <span>{o.name}</span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                {o.kind === 'person' ? 'Person' : 'Company'}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p id={`${uid}-hint`} className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
        Markdown works. Type @ to mention someone.
      </p>
    </div>
  );
}
