'use client';

import { findNames, nameWords, type NameEntry, type NameMatch } from '@crm/db/names';
import type { NameList } from '@/server/model/names';

/**
 * Everyone's name, on this device, for ⌘K: names come up with each key, with
 * no wait for the server and no connection needed. The list holds names, where
 * people work and nothing else; it's kept in IndexedDB between visits, checked
 * against the server each time ⌘K opens, and deleted on sign-out.
 */

export interface LocalHit {
  kind: 'person' | 'company';
  id: string;
  title: string;
  subtitle: string | null;
  href: string;
  match: NameMatch;
}

interface Entry extends NameEntry {
  title: string;
  subtitle: string | null;
}
interface Index {
  version: string;
  people: Entry[];
  companies: Entry[];
}

export function buildIndex(version: string, list: NameList): Index {
  return {
    version,
    people: list.people.map(([id, name, nick, company, rank]) => ({
      id,
      title: name,
      subtitle:
        [nick ? `“${nick}”` : null, list.companies[company]?.[1]].filter(Boolean).join(' · ') ||
        null,
      words: [...nameWords(name), ...(nick ? nameWords(nick) : [])],
      rank,
    })),
    companies: list.companies.map(([id, name]) => ({
      id,
      title: name,
      subtitle: null,
      words: nameWords(name),
      rank: 0,
    })),
  };
}

/** People, then companies, whose names match. An email or phone is for the server to find. */
export function searchNames(index: Index, query: string): LocalHit[] {
  if (query.includes('@') || !/\p{L}/u.test(query)) return [];
  const people = findNames(index.people, query, 8);
  const companies = findNames(index.companies, query, 4);
  // A company spelled right means the person a typo away isn't who was meant.
  const typo = (hits: { match: NameMatch }[]) => hits.length > 0 && hits[0]!.match === 'typo';
  const sure = [people, companies].some((h) => h.length > 0 && !typo(h));
  const keep = <T extends { match: NameMatch }>(hits: T[]) => (sure && typo(hits) ? [] : hits);
  return [
    ...keep(people).map(({ entry, match }) => toHit('person', entry, match)),
    ...keep(companies).map(({ entry, match }) => toHit('company', entry, match)),
  ];
}

const toHit = (kind: LocalHit['kind'], e: Entry, match: NameMatch): LocalHit => ({
  kind,
  id: e.id,
  title: e.title,
  subtitle: e.subtitle,
  href: `/${kind === 'person' ? 'people' : 'companies'}/${e.id}`,
  match,
});

// ─── The copy on this device ──────────────────────────────────────────────────

let current: Index | null = null;
let loading: Promise<Index | null> | null = null;
/** Moves on at sign-out, so a download still on its way isn't kept. */
let era = 0;

export const nameIndex = () => current;

/** Read the saved copy, then bring it up to date. Resolves with the newest there is. */
export function refreshNames(onChange?: (index: Index) => void): Promise<Index | null> {
  loading ??= load(onChange).finally(() => {
    loading = null;
  });
  return loading;
}

async function load(onChange?: (index: Index) => void): Promise<Index | null> {
  const mine = era;
  const use = (version: string, list: NameList) => {
    if (mine !== era) return;
    current = buildIndex(version, list);
    onChange?.(current);
  };
  if (!current) {
    const saved = await readSaved();
    if (saved) use(saved.version, saved.list);
  }
  try {
    const unzips = 'DecompressionStream' in globalThis;
    const have = encodeURIComponent(current?.version ?? '');
    const res = await fetch(`/api/names?v=${have}${unzips ? '&gz' : ''}`, { cache: 'no-store' });
    if (res.status === 401) await forgetNames();
    else if (res.status === 200) {
      const fresh = (await (
        unzips && res.body
          ? new Response(res.body.pipeThrough(new DecompressionStream('gzip')))
          : res
      ).json()) as Saved;
      if (mine === era) {
        use(fresh.version, fresh.list);
        await writeSaved(fresh);
      }
    }
  } catch {
    // Offline: the saved copy stands.
  }
  return current;
}

/** Signing out: nothing readable stays on this device. */
export async function forgetNames(): Promise<void> {
  era++;
  current = null;
  await withStore('readwrite', (s) => s.delete(KEY));
}

interface Saved {
  version: string;
  list: NameList;
}
const DB = 'crm-names';
const STORE = 'lists';
/** Change when the list's shape does, so an old copy is never read as a new one. */
const KEY = 'v1';

const readSaved = async () =>
  ((await withStore('readonly', (s) => s.get(KEY))) as Saved | undefined) ?? null;
const writeSaved = (saved: Saved) => withStore('readwrite', (s) => s.put(saved, KEY));

/** One request against the store. Private windows may refuse storage: then there's no copy. */
function withStore(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest,
): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        const conn = open.result;
        const tx = conn.transaction(STORE, mode);
        const req = run(tx.objectStore(STORE));
        const done = (value: unknown) => {
          conn.close();
          resolve(value);
        };
        tx.oncomplete = () => done(req.result);
        tx.onerror = () => done(undefined);
        tx.onabort = () => done(undefined);
      };
    } catch {
      resolve(undefined);
    }
  });
}
