/**
 * Unsaved writing, kept in this browser until it's saved or thrown away. Each
 * form has a key (`note:per_x`, `person:new`); a draft holds only the fields
 * that were changed, with what each said before, so a draft written against an
 * older version of a record can be spotted instead of overwriting it.
 *
 * Pure logic over a Storage-like object; `components/drafts.tsx` wires it to
 * the page. Never throws: a full or blocked storage just means no drafts.
 */

export interface DraftField {
  value: string;
  /** What the field said before it was edited. */
  base: string;
}

export interface Draft {
  fields: Record<string, DraftField>;
  /** What to call it in a list of drafts: "Note about Sarah Chen". */
  label: string;
  /** The page it was being written on. */
  href: string;
  /** ISO time of the last keystroke. */
  at: string;
}

export interface DraftStore {
  readonly length: number;
  key(i: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFIX = 'crm.draft.';
/** Drafts nobody came back to are dropped after this long. */
export const DRAFT_DAYS = 30;

const attempt = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

function parse(raw: string | null, now: Date): Draft | null {
  if (!raw) return null;
  const d = attempt(() => JSON.parse(raw) as Partial<Draft> | null, null);
  if (!d || typeof d !== 'object' || !d.fields || typeof d.at !== 'string') return null;
  const age = now.getTime() - new Date(d.at).getTime();
  if (!(age < DRAFT_DAYS * 86_400_000)) return null;
  const fields = Object.fromEntries(
    Object.entries(d.fields).filter(
      ([, f]) => !!f && typeof f.value === 'string' && typeof f.base === 'string',
    ),
  );
  if (Object.keys(fields).length === 0) return null;
  return { fields, at: d.at, label: String(d.label ?? ''), href: String(d.href ?? '/') };
}

export function readDraft(store: DraftStore | null, key: string, now = new Date()): Draft | null {
  return attempt(() => parse(store?.getItem(PREFIX + key) ?? null, now), null);
}

/**
 * Save what's changed. Fields back at their starting point drop out, and an
 * empty draft is removed. A field already in the draft keeps the base it had
 * when it was first edited.
 */
export function writeDraft(
  store: DraftStore | null,
  key: string,
  current: Record<string, DraftField>,
  about: { label: string; href: string },
  now = new Date(),
): void {
  const before = readDraft(store, key, now);
  const fields: Record<string, DraftField> = {};
  for (const [name, f] of Object.entries(current)) {
    const base = before?.fields[name]?.base ?? f.base;
    if (f.value !== base && f.value !== f.base) fields[name] = { value: f.value, base };
  }
  if (Object.keys(fields).length === 0) return clearDraft(store, key);
  const draft: Draft = { fields, ...about, at: now.toISOString() };
  attempt(() => store?.setItem(PREFIX + key, JSON.stringify(draft)), undefined);
}

export function clearDraft(store: DraftStore | null, key: string): void {
  attempt(() => store?.removeItem(PREFIX + key), undefined);
}

/** Every draft, newest first. Expired and unreadable ones are removed on the way. */
export function listDrafts(
  store: DraftStore | null,
  now = new Date(),
): { key: string; draft: Draft }[] {
  return attempt(() => {
    if (!store) return [];
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter(
      (k): k is string => !!k?.startsWith(PREFIX),
    );
    const out: { key: string; draft: Draft }[] = [];
    for (const k of keys) {
      const draft = parse(store.getItem(k), now);
      if (draft) out.push({ key: k.slice(PREFIX.length), draft });
      else store.removeItem(k);
    }
    return out.sort((a, b) => b.draft.at.localeCompare(a.draft.at));
  }, []);
}

export function clearAllDrafts(store: DraftStore | null): void {
  for (const { key } of listDrafts(store)) clearDraft(store, key);
}

/** Which of a draft's fields still differ from the form, and if the record moved on since. */
export function compareDraft(
  draft: Draft,
  form: Record<string, DraftField>,
): { changed: string[]; stale: boolean } {
  const changed = Object.keys(draft.fields).filter(
    (name) => form[name] && form[name].value !== draft.fields[name]!.value,
  );
  return { changed, stale: changed.some((n) => form[n]!.base !== draft.fields[n]!.base) };
}
