'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { findPeople } from '@/server/actions';
import { inputClass } from './ui';

export type PickedPerson = { id: string; name: string };

/**
 * Pick one person (or several, with `multiple`) by typing a few letters, in
 * place of a <select> listing everyone: with thousands of people that list
 * made each page that had one send every name. An ARIA combobox: arrows move,
 * Enter picks, Escape closes, Backspace in the empty box removes the last
 * pick. Submits one hidden input per pick under `name`, as the select did.
 */
export function PersonPicker({
  name,
  label,
  multiple = false,
  initial = [],
  exclude,
  required = false,
  placeholder = 'Type a name',
  autoFocus,
  onChange,
}: {
  name: string;
  label: string;
  multiple?: boolean;
  initial?: PickedPerson[];
  exclude?: string;
  required?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /** For a picker outside a form: hears about every pick and removal. */
  onChange?: (picked: PickedPerson[]) => void;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PickedPerson[]>(initial);
  const [text, setText] = useState('');
  const [options, setOptions] = useState<PickedPerson[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const q = text.trim();
    if (!q) {
      setOptions([]);
      setSearched(false);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const found = await findPeople(q, exclude);
      if (cancelled) return;
      const taken = new Set(picked.map((p) => p.id));
      setOptions(found.filter((p) => !taken.has(p.id)));
      setActive(0);
      setSearched(true);
      setOpen(true);
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [text, exclude, picked]);

  const update = (next: PickedPerson[]) => {
    setPicked(next);
    onChange?.(next);
  };
  const choose = (p: PickedPerson) => {
    update(multiple ? [...picked, p] : [p]);
    setText('');
    setOptions([]);
    setOpen(false);
    inputRef.current?.focus();
  };
  const remove = (pid: string) => {
    update(picked.filter((p) => p.id !== pid));
    inputRef.current?.focus();
  };

  const showInput = multiple || picked.length === 0;
  const expanded = open && text.trim().length > 0 && searched;

  return (
    <div className="relative">
      {picked.map((p) => (
        <input key={p.id} type="hidden" name={name} value={p.id} />
      ))}
      {picked.length > 0 ? (
        <ul className="mb-1.5 flex flex-wrap gap-1.5" aria-label={`${label}: chosen`}>
          {picked.map((p) => (
            <li
              key={p.id}
              className="flex items-center gap-1 rounded-full bg-neutral-100 py-0.5 pl-2.5 pr-1 text-sm dark:bg-neutral-800"
            >
              {p.name}
              <button
                type="button"
                onClick={() => remove(p.id)}
                aria-label={`Remove ${p.name}`}
                className="rounded-full px-1.5 text-neutral-500 hover:bg-neutral-200 hover:text-neutral-900 focus-visible:outline focus-visible:outline-2 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {showInput ? (
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={expanded && options[active] ? `${id}-${active}` : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          // Native validation for "required": the box only counts once someone is picked.
          required={required && picked.length === 0}
          value={text}
          placeholder={placeholder}
          className={inputClass}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && options.length) {
              e.preventDefault();
              setOpen(true);
              setActive((active + 1) % options.length);
            } else if (e.key === 'ArrowUp' && options.length) {
              e.preventDefault();
              setActive((active - 1 + options.length) % options.length);
            } else if (e.key === 'Enter' && expanded) {
              e.preventDefault();
              const o = options[active];
              if (o) choose(o);
            } else if (e.key === 'Escape' && expanded) {
              e.preventDefault();
              setOpen(false);
            } else if (e.key === 'Backspace' && !text && picked.length) {
              remove(picked[picked.length - 1]!.id);
            }
          }}
        />
      ) : null}
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        hidden={!expanded}
        className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-neutral-200 bg-white py-1 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
      >
        {options.length === 0 ? (
          <li className="px-3 py-1.5 text-neutral-500" role="presentation">
            Nobody by that name
          </li>
        ) : (
          options.map((o, i) => (
            <li
              key={o.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(o);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-1.5 ${
                i === active ? 'bg-neutral-100 dark:bg-neutral-800' : ''
              }`}
            >
              {o.name}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
