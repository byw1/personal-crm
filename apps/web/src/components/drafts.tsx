'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionState } from '@/server/actions';
import {
  clearDraft,
  compareDraft,
  listDrafts,
  readDraft,
  writeDraft,
  type Draft,
  type DraftField,
  type DraftStore,
} from '@/lib/drafts';

/** Autosaved drafts on the page. The rules are in `lib/drafts.ts`. */

export function draftStore(): DraftStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const here = () => window.location.pathname + window.location.search;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const SKIP = ['hidden', 'password', 'file', 'checkbox', 'radio', 'submit', 'button'];

function fieldsOf(form: HTMLFormElement): Record<string, { el: Field } & DraftField> {
  const out: Record<string, { el: Field } & DraftField> = {};
  for (const el of Array.from(form.elements)) {
    const ok =
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement ||
      (el instanceof HTMLInputElement && !SKIP.includes(el.type));
    if (!ok || !el.name) continue;
    const base =
      el instanceof HTMLSelectElement
        ? ((Array.from(el.options).find((o) => o.defaultSelected) ?? el.options[0])?.value ?? '')
        : el.defaultValue;
    out[el.name] = { el, base, value: el.value };
  }
  return out;
}

const fill = (form: HTMLFormElement, draft: Draft) => {
  const fields = fieldsOf(form);
  for (const [name, f] of Object.entries(draft.fields))
    if (fields[name]) fields[name].el.value = f.value;
};

function Banner({
  stale,
  onUse,
  onDiscard,
}: {
  stale: boolean;
  onUse?: () => void;
  onDiscard: () => void;
}) {
  const button =
    'font-medium text-neutral-900 underline-offset-2 hover:underline dark:text-neutral-100';
  return (
    <p
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400"
    >
      {stale
        ? 'You left an edit here, but this has changed since.'
        : 'Picked up where you left off.'}
      {stale && onUse ? (
        <button type="button" className={button} onClick={onUse}>
          Use my edit
        </button>
      ) : null}
      <button type="button" className={button} onClick={onDiscard}>
        Discard draft
      </button>
    </p>
  );
}

/**
 * Put this inside a form to keep what's typed in its text boxes, dates and
 * menus until it's saved. It fills them back in when the form next opens and
 * says so. Forms that stay on the page pass their action `state`: a save
 * clears the draft, and a refused save puts the words back. A form that
 * redirects when saved clears it on leaving. A link or button marked
 * `data-discard-draft` (Cancel) throws it away.
 */
export function FormDraft({
  id,
  label,
  state,
}: {
  id: string;
  label: string;
  state?: ActionState;
}) {
  const at = useRef<HTMLSpanElement>(null);
  const [notice, setNotice] = useState<{ draft: Draft; stale: boolean } | null>(null);
  const about = useRef(label);
  about.current = label;

  const restore = useCallback(() => {
    const form = at.current?.closest('form');
    const draft = readDraft(draftStore(), id);
    if (!form || !draft) return;
    const { changed, stale } = compareDraft(draft, fieldsOf(form));
    if (!changed.length) return;
    if (!stale) fill(form, draft);
    setNotice({ draft, stale });
  }, [id]);

  useEffect(() => {
    const form = at.current?.closest('form');
    if (!form) return;
    restore();
    const openedAt = window.location.pathname;
    let submitted = false;
    const onInput = () =>
      writeDraft(draftStore(), id, fieldsOf(form), { label: about.current, href: here() });
    const onSubmit = () => (submitted = true);
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest('[data-discard-draft]')) clearDraft(draftStore(), id);
    };
    form.addEventListener('input', onInput);
    form.addEventListener('change', onInput);
    form.addEventListener('submit', onSubmit);
    form.addEventListener('click', onClick);
    return () => {
      form.removeEventListener('input', onInput);
      form.removeEventListener('change', onInput);
      form.removeEventListener('submit', onSubmit);
      form.removeEventListener('click', onClick);
      // Saving led to another page, so the save worked. An error screen keeps
      // the address, and so the draft.
      if (submitted) {
        setTimeout(() => {
          if (window.location.pathname !== openedAt) clearDraft(draftStore(), id);
        }, 500);
      }
    };
  }, [id, restore]);

  useEffect(() => {
    if (state?.ok) {
      clearDraft(draftStore(), id);
      setNotice(null);
    } else if (state?.error) restore();
  }, [state, id, restore]);

  return (
    <>
      <span ref={at} hidden />
      {notice ? (
        <Banner
          stale={notice.stale}
          onUse={() => {
            const form = at.current?.closest('form');
            if (!form) return;
            fill(form, notice.draft);
            form.dispatchEvent(new Event('input'));
            setNotice({ ...notice, stale: false });
          }}
          onDiscard={() => {
            const form = at.current?.closest('form');
            clearDraft(draftStore(), id);
            setNotice(null);
            if (form) for (const f of Object.values(fieldsOf(form))) f.el.value = f.base;
          }}
        />
      ) : null}
    </>
  );
}

/**
 * The same for one text box held in React state. Give it the text it starts
 * with; render `banner` near the box and call `clear` once it's saved. Pass
 * `null` as the id for no draft.
 */
export function useTextDraft(
  id: string | null,
  label: string,
  start: string,
  text: string,
  setText: (text: string) => void,
) {
  const last = useRef(start);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [stale, setStale] = useState(false);

  // Runs once per id, before the effect below has anything to save.
  useEffect(() => {
    const found = id ? readDraft(draftStore(), id) : null;
    const f = found?.fields.text;
    if (!found || !f || f.value === start) return;
    setDraft(found);
    setStale(f.base !== start);
    if (f.base === start) setText(f.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!id || text === last.current) return;
    last.current = text;
    if (!text.trim()) clearDraft(draftStore(), id);
    else
      writeDraft(draftStore(), id, { text: { value: text, base: start } }, { label, href: here() });
  }, [id, text, start, label]);

  const clear = useCallback(() => {
    if (id) clearDraft(draftStore(), id);
    setDraft(null);
  }, [id]);

  const banner = draft ? (
    <Banner
      stale={stale}
      onUse={() => {
        setText(draft.fields.text!.value);
        setStale(false);
      }}
      onDiscard={() => {
        clear();
        setText(start);
      }}
    />
  ) : null;
  return { clear, banner };
}

/** True when there's an unsaved draft under this key. */
export function useHasDraft(id: string, recheck?: unknown): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => setHas(!!readDraft(draftStore(), id)), [id, recheck]);
  return has;
}

/** On Today: what you started writing elsewhere and didn't save. */
export function UnfinishedDrafts() {
  const [drafts, setDrafts] = useState<{ key: string; draft: Draft }[]>([]);
  const load = useCallback(
    () => setDrafts(listDrafts(draftStore()).filter(({ draft }) => draft.href !== '/')),
    [],
  );
  useEffect(() => {
    load();
    window.addEventListener('storage', load);
    return () => window.removeEventListener('storage', load);
  }, [load]);
  if (!drafts.length) return null;
  return (
    <section
      aria-label="Unfinished drafts"
      className="rounded-xl border border-neutral-200 bg-white px-4 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-900"
    >
      <ul>
        {drafts.slice(0, 4).map(({ key, draft }) => (
          <li key={key} className="flex items-center justify-between gap-3 py-1">
            <Link href={draft.href} className="min-w-0 truncate underline-offset-2 hover:underline">
              <span className="font-medium">Unfinished: </span>
              {draft.label}
            </Link>
            <button
              type="button"
              aria-label={`Discard ${draft.label}`}
              className="shrink-0 py-1 text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
              onClick={() => {
                clearDraft(draftStore(), key);
                load();
              }}
            >
              Discard
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
