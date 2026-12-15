import type { Database } from './client.js';

/**
 * Full-text search over people, companies and notes, backed by the
 * `search_index` FTS5 table that triggers keep current (see the
 * `0002_search` migration). Matches word prefixes, so "sar str" finds
 * "Sarah from Stripe". Archived and trashed records are left out.
 */

export interface SearchHit {
  kind: 'person' | 'company' | 'note';
  id: string;
  title: string;
  /** For notes: the person or company the note is about. */
  parentId: string | null;
  snippet: string;
}

/** Turn what someone typed into a safe FTS5 query: every word, as a prefix. */
export function toFtsQuery(input: string): string | null {
  const words = input
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}@._+-]+/u)
    .map((w) => w.replace(/"/g, '').trim())
    .filter(Boolean)
    .slice(0, 8);
  if (words.length === 0) return null;
  return words.map((w) => `"${w}"*`).join(' ');
}

export function searchIndex(
  db: Database,
  input: string,
  opts: { limit?: number; kinds?: SearchHit['kind'][] } = {},
): SearchHit[] {
  const q = toFtsQuery(input);
  if (!q) return [];
  const kinds = opts.kinds?.length ? opts.kinds : ['person', 'company', 'note'];
  const rows = db.$client
    .prepare(
      `select s.kind, s.ref_id as id, s.title, s.parent_id as parentId,
              snippet(search_index, -1, '[', ']', '…', 12) as snippet
         from search_index s
        where search_index match ?
          and s.kind in (${kinds.map(() => '?').join(',')})
          and case s.kind
                when 'person' then exists (select 1 from people p where p.id = s.ref_id
                                           and p.deleted_at is null and p.archived_at is null)
                when 'company' then exists (select 1 from companies c where c.id = s.ref_id
                                            and c.deleted_at is null and c.archived_at is null)
                else exists (select 1 from notes n where n.id = s.ref_id and n.deleted_at is null)
              end
        order by case s.kind when 'person' then 0 when 'company' then 1 else 2 end, rank
        limit ?`,
    )
    .all(q, ...kinds, opts.limit ?? 20) as SearchHit[];
  return rows;
}
