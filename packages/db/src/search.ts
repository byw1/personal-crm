import type { Database } from './client.js';
import { foldWord, nameVariants, typoDistance, typoBudget, type NameMatch } from './names.js';

/**
 * Search everything: people, companies, notes, what was said in calls and
 * meetings, reminders, emails (subject and snippet), things to bring up and
 * custom fields (the field's name and what's filled in).
 *
 * Triggers keep one row per record in `search_index`, and the full-text index
 * over it, `search_fts` (migrations 0002, 0011 and 0016). A search tries, in order:
 *
 * 1. every word as typed, as the start of a word: "sar str" is Sarah at Stripe;
 * 2. other forms of a name: "bob" is Robert, too;
 * 3. a person's name plus words from something about them: "sarah pricing";
 * 4. only if that finds nothing, words a typo away: "micheal", "pricng".
 *
 * Archived people and companies, and anything in the trash, are left out.
 */

export const SEARCH_KINDS = [
  'person',
  'company',
  'field',
  'note',
  'touch',
  'reminder',
  'email',
  'point',
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface SearchHit {
  /**
   * `touch` is a call, meeting or text; `point` is something to bring up;
   * `field` is what someone has for a custom field. */
  kind: SearchKind;
  id: string;
  /** Empty for notes, touches and points, which are all text. A field's is its name. */
  title: string;
  /** The person or company it's about. */
  parentId: string | null;
  snippet: string;
  /** When it happened, was written or is due. Null for people, companies and fields. */
  at: string | null;
  match: NameMatch;
}

const parts = (input: string) =>
  input
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}@._+-]+/u)
    .map((w) => w.replace(/"/g, '').trim())
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .slice(0, 8);

/** Turn what someone typed into a safe FTS5 query: every word, as a prefix. */
export function toFtsQuery(input: string): string | null {
  const words = parts(input);
  if (words.length === 0) return null;
  return words.map((w) => `"${w}"*`).join(' ');
}

const quote = (w: string) => `"${w.replace(/"/g, '')}"`;
const either = (terms: string[]) => (terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0]!);

/**
 * Per kind: which records may show, who they're about and when they happened.
 * `d` is the `search_index` row. Kinds with a person or company behind them
 * go with it to the trash.
 */
const live = (id: string) =>
  `(${id} is null
     or exists (select 1 from people p where p.id = ${id} and p.deleted_at is null)
     or exists (select 1 from companies c where c.id = ${id} and c.deleted_at is null))`;

const SOURCES: Record<SearchKind, { show: string; at: string; parent: string }> = {
  person: {
    show: `exists (select 1 from people p where p.id = d.ref_id
             and p.deleted_at is null and p.archived_at is null)`,
    at: 'null',
    parent: 'null',
  },
  company: {
    show: `exists (select 1 from companies c where c.id = d.ref_id
             and c.deleted_at is null and c.archived_at is null)`,
    at: 'null',
    parent: 'null',
  },
  field: {
    show: `exists (select 1 from custom_values v join custom_fields f on f.id = v.field_id
                    where v.id = d.ref_id and f.deleted_at is null)
           and ${live('d.parent_id')}`,
    at: 'null',
    parent: 'd.parent_id',
  },
  note: {
    show: `exists (select 1 from notes n where n.id = d.ref_id and n.deleted_at is null)
           and ${live('d.parent_id')}`,
    at: '(select created_at from notes where id = d.ref_id)',
    parent: 'd.parent_id',
  },
  touch: {
    // An email logged as a touch says only its subject, which the email has too.
    show: `exists (select 1 from touches t where t.id = d.ref_id and t.deleted_at is null)
           and exists (select 1 from touch_people tp join people p on p.id = tp.person_id
                        where tp.touch_id = d.ref_id and p.deleted_at is null)
           and d.ref_id not in (select touch_id from email_messages where touch_id is not null)`,
    at: '(select occurred_at from touches where id = d.ref_id)',
    parent: `(select tp.person_id from touch_people tp join people p on p.id = tp.person_id
               where tp.touch_id = d.ref_id and p.deleted_at is null order by tp.rowid limit 1)`,
  },
  reminder: {
    show: `exists (select 1 from reminders r where r.id = d.ref_id and r.deleted_at is null)
           and ${live('d.parent_id')}`,
    at: '(select due_on from reminders where id = d.ref_id)',
    parent: 'd.parent_id',
  },
  email: {
    show: `exists (select 1 from email_people ep join people p on p.id = ep.person_id
                    where ep.email_id = d.ref_id and p.deleted_at is null)`,
    at: '(select sent_at from email_messages where id = d.ref_id)',
    parent: `(select ep.person_id from email_people ep join people p on p.id = ep.person_id
               where ep.email_id = d.ref_id and p.deleted_at is null
               order by ep.role <> 'from', ep.rowid limit 1)`,
  },
  point: {
    show: live('d.parent_id'),
    at: '(select created_at from talking_points where id = d.ref_id)',
    parent: 'd.parent_id',
  },
};

const byKind = (kinds: readonly SearchKind[], pick: (k: SearchKind) => string) =>
  `case d.kind ${kinds.map((k) => `when '${k}' then ${pick(k)}`).join(' ')} end`;

export interface SearchOptions {
  limit?: number;
  kinds?: SearchKind[];
  /** Only what was typed: no nicknames, no typos. */
  exact?: boolean;
  /** Put around the matched words in `snippet`. */
  marks?: [string, string];
  /**
   * SQL each kind must also meet, where `d.ref_id` is the record. What it
   * leaves out is as good as absent: it takes no place in the results and
   * doesn't stop a typo from being forgiven. Never build it from user input.
   */
  only?: Partial<Record<SearchKind, string>>;
}

/** Words that join a name to a topic, and say nothing about either. */
const JOINERS = new Set(
  'a about an and at for from in me my of on or re regarding the to with'.split(' '),
);

export function searchIndex(db: Database, input: string, opts: SearchOptions = {}): SearchHit[] {
  const words = parts(input);
  if (words.length === 0) return [];
  const limit = opts.limit ?? 20;
  const asked = opts.kinds?.length ? opts.kinds : [...SEARCH_KINDS];
  // One letter starts a word in nearly every note: names only until there's more.
  const single = words.length === 1 && words[0]!.length === 1;
  const names = asked.filter((k) => k === 'person' || k === 'company');
  const kinds = single && names.length ? names : SEARCH_KINDS.filter((k) => asked.includes(k));

  const show = (k: SearchKind) => {
    const only = opts.only?.[k];
    return only ? `(${SOURCES[k].show}) and (${only})` : SOURCES[k].show;
  };

  const found = new Map<string, Found>();
  const run = (
    match: string,
    how: NameMatch,
    within: readonly SearchKind[],
    about: string[] = [],
  ) => {
    if (!within.length) return;
    for (const hit of matches(db, match, within, limit, about, show)) {
      const key = `${hit.kind}:${hit.id}`;
      if (!found.has(key)) found.set(key, { ...hit, query: match, match: how });
    }
  };

  const strict = words.map((w) => `${quote(w)}*`);
  run(strict.join(' AND '), 'exact', kinds);

  const byPhone = phoneDigits(input);
  if (byPhone && kinds.includes('person')) {
    for (const hit of peopleByPhone(db, byPhone, limit, show('person'))) {
      if (!found.has(`person:${hit.id}`)) found.set(`person:${hit.id}`, hit);
    }
  }

  if (!opts.exact) {
    // "bob" → "bob"* or a name that Bob is short for.
    const named = words.map((w, i) => {
      const variants = nameVariants(w);
      return variants.length
        ? either([strict[i]!, `{title} : ${either(variants.map(quote))}`])
        : null;
    });
    if (kinds.includes('person') && named.some(Boolean)) {
      run(named.map((n, i) => n ?? strict[i]!).join(' AND '), 'nickname', ['person']);
    }

    const texts = kinds.filter((k) => k !== 'person' && k !== 'company');
    const said = words.filter((w) => !JOINERS.has(w.toLowerCase()));
    if (texts.length && said.length > 1) {
      for (const { name, rest } of splits(said)) {
        const people = peopleNamed(db, name);
        if (people.length) {
          run(rest.map((w) => `${quote(w)}*`).join(' AND '), 'exact', texts, people);
        }
      }
    }

    const none = (ks: readonly SearchKind[]) =>
      ![...found.values()].some((h) => ks.includes(h.kind));
    // Nobody by that name: allow for a slip, even if a note has the same one.
    const retry = none(kinds) ? kinds : none(names) ? names : [];
    if (retry.length) {
      const close = words.map((w, i) => {
        const near = nearWords(db, w);
        return near.length ? either([strict[i]!, ...near.map(quote)]) : strict[i]!;
      });
      const match = close.join(' AND ');
      if (match !== strict.join(' AND ')) run(match, 'typo', retry);
    }
  }

  return withSnippets(db, share([...found.values()], kinds, limit), opts.marks ?? ['[', ']']);
}

interface Found extends Omit<SearchHit, 'snippet'> {
  rowid: number;
  /** The full-text query that found it, for marking the words. Null: found another way. */
  query: string | null;
}

type Row = Omit<Found, 'query' | 'match'>;

/** Up to `limit` of each kind, best first; `about` keeps what involves those people. */
function matches(
  db: Database,
  query: string,
  kinds: readonly SearchKind[],
  limit: number,
  about: string[],
  show: (k: SearchKind) => string,
): Row[] {
  const those = about.length ? `(${about.map(() => '?').join(',')})` : '';
  const involves = about.length
    ? `and d.id in (
         select id from search_index where parent_id in ${those}
         union all select i.id from touch_people x
           join search_index i on i.ref_id = x.touch_id and i.kind = 'touch' where x.person_id in ${those}
         union all select i.id from email_people x
           join search_index i on i.ref_id = x.email_id and i.kind = 'email' where x.person_id in ${those}
         union all select i.id from note_mentions x
           join search_index i on i.ref_id = x.note_id and i.kind = 'note' where x.person_id in ${those})`
    : '';
  const rows = db.$client
    .prepare(
      `select d.id as rowid, d.kind, d.ref_id as id, d.title,
              ${byKind(kinds, (k) => SOURCES[k].parent)} as parentId,
              ${byKind(kinds, (k) => SOURCES[k].at)} as at
         from (select f.id, f.score,
                      row_number() over (partition by f.kind order by f.score) as place
                 from (select d.id, d.kind, bm25(search_fts, 10.0, 1.0) as score
                         from search_fts join search_index d on d.id = search_fts.rowid
                        where search_fts match ?
                          and d.kind in (${kinds.map(() => '?').join(',')})
                          ${involves}
                          and ${byKind(kinds, (k) => `(${show(k)})`)}) f) best
         join search_index d on d.id = best.id
        where best.place <= ?
        order by best.score`,
    )
    .all(
      query,
      ...kinds,
      ...(about.length ? [about, about, about, about].flat() : []),
      limit,
    ) as (Omit<Row, 'at'> & { at: number | string | null })[];
  return rows.map((r) => ({
    ...r,
    at: typeof r.at === 'number' ? new Date(r.at).toISOString() : r.at,
  }));
}

/** "sarah acme pricing" → Sarah + acme pricing, Sarah Acme + pricing, and the other way round. */
function splits(words: string[]): { name: string[]; rest: string[] }[] {
  const out: { name: string[]; rest: string[] }[] = [];
  for (let n = Math.min(2, words.length - 1); n >= 1; n--) {
    out.push({ name: words.slice(0, n), rest: words.slice(n) });
    out.push({ name: words.slice(-n), rest: words.slice(0, -n) });
  }
  return out;
}

/** People whose own name has all of these words, or another form of them. */
function peopleNamed(db: Database, words: string[]): string[] {
  const query = words
    .map((w) => `{title} : ${either([`${quote(w)}*`, ...nameVariants(w).map(quote)])}`)
    .join(' AND ');
  return (
    db.$client
      .prepare(
        `select d.ref_id as id from search_fts join search_index d on d.id = search_fts.rowid
          where search_fts match ? and d.kind = 'person' order by rank limit 50`,
      )
      .all(query) as { id: string }[]
  ).map((r) => r.id);
}

/** Words in the index a slip or two from this one, closest and most used first. */
function nearWords(db: Database, word: string, max = 8): string[] {
  const typed = foldWord(word);
  const slips = typoBudget(typed);
  if (slips === 0 || !/^\p{L}+$/u.test(typed)) return [];
  const read = db.$client.prepare(
    `select term, doc from search_words where term >= ? and term < ? and length(term) >= ?`,
  );
  const near: { term: string; doc: number; d: number }[] = [];
  // Words starting with the same letter, or with the first two swapped.
  for (const start of new Set([typed[0]!, typed[1]! + typed[0]!])) {
    const rows = read.all(start, `${start}\u{10ffff}`, typed.length - slips) as {
      term: string;
      doc: number;
    }[];
    for (const r of rows) {
      const d = typoDistance(typed, r.term);
      if (d !== null) near.push({ ...r, d });
    }
  }
  return near
    .sort((a, b) => a.d - b.d || b.doc - a.doc)
    .slice(0, max)
    .map((r) => r.term);
}

/** The digits, when what's typed is a phone number or a good part of one. */
function phoneDigits(input: string): string | null {
  if (!/^[\d\s().+/-]+$/.test(input.trim())) return null;
  const digits = input.replace(/\D/g, '');
  return digits.length >= 4 ? digits : null;
}

/** "(512) 555-0100", however it was typed or saved. */
function peopleByPhone(db: Database, digits: string, limit: number, show: string): Found[] {
  const rows = db.$client
    .prepare(
      `select d.id as rowid, d.ref_id as id, d.title from search_index d
        where d.kind = 'person' and d.ref_id in
              (select person_id from contact_methods
                where kind = 'phone' and normalized like '%' || ? || '%')
          and ${show}
        limit ?`,
    )
    // Saved with or without a country code, and with or without the 0 dialled
    // at home ("06 12…" is "+33 6 12…"): the last eight digits decide.
    .all(digits.length > 8 ? digits.slice(-8) : digits, limit) as {
    rowid: number;
    id: string;
    title: string;
  }[];
  return rows.map((r) => ({
    ...r,
    kind: 'person',
    parentId: null,
    at: null,
    match: 'exact',
    query: null,
  }));
}

/**
 * At most `limit` hits in all, a fair share for each kind: forty matching
 * emails don't push out the one reminder. Kinds stay in their usual order.
 */
function share(found: Found[], kinds: readonly SearchKind[], limit: number): Found[] {
  const lists = kinds.map((k) => found.filter((h) => h.kind === k));
  const take = lists.map(() => 0);
  for (let left = limit, moved = true; left > 0 && moved;) {
    moved = false;
    for (let i = 0; i < lists.length && left > 0; i++) {
      if (take[i]! < lists[i]!.length) {
        take[i]!++;
        left--;
        moved = true;
      }
    }
  }
  return lists.flatMap((list, i) => list.slice(0, take[i]));
}

function withSnippets(db: Database, hits: Found[], marks: [string, string]): SearchHit[] {
  const text = new Map<number, string>();
  for (const query of new Set(hits.map((h) => h.query))) {
    if (query === null) continue;
    const ids = hits.filter((h) => h.query === query).map((h) => h.rowid);
    for (let i = 0; i < ids.length; i += 500) {
      const some = ids.slice(i, i + 500);
      const rows = db.$client
        .prepare(
          `select rowid, snippet(search_fts, -1, ?, ?, '…', 12) as snippet from search_fts
            where search_fts match ? and rowid in (${some.map(() => '?').join(',')})`,
        )
        .all(...marks, query, ...some) as { rowid: number; snippet: string }[];
      for (const r of rows) text.set(r.rowid, r.snippet);
    }
  }
  return hits.map(({ rowid, query: _q, ...h }) => ({ ...h, snippet: text.get(rowid) ?? '' }));
}
