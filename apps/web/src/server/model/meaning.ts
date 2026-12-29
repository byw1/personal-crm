/**
 * Search by meaning, without AI: widen the question into related words
 * (`meaningTerms` in @crm/core) and look for any of them in notes and touch
 * logs, best matches first. With AI on, server/ai/meaning.ts widens the
 * words further and has Claude reread these matches.
 */
import type { Database } from '@crm/db';
import { fullName, meaningTerms, termsToFts } from '@crm/core/shared';

export interface MeaningHit {
  kind: 'note' | 'touch';
  id: string;
  text: string;
  at: Date;
  people: { id: string; name: string }[];
  /** Why it matched: Claude's reason, or the words that matched. */
  why: string | null;
}

const plain = (body: string) => body.replace(/@\[([^\]\n]+)\]\([^)]+\)/g, '$1');

/** Notes and touch logs mentioning any of `terms`, best first, up to `limit`. */
export function searchByTerms(db: Database, terms: string[], limit = 40): MeaningHit[] {
  const fts = termsToFts(terms);
  if (!fts) return [];
  const out: (MeaningHit & { score: number })[] = [];

  let noteRows: { id: string; body: string; at: number; personId: string | null; rank: number }[] =
    [];
  try {
    noteRows = db.$client
      .prepare(
        `select n.id, n.body, n.created_at as at, n.person_id as personId, f.rank as rank
           from search_fts f join search_index s on s.id = f.rowid
           join notes n on s.kind = 'note' and n.id = s.ref_id
          where search_fts match ? and n.deleted_at is null
          order by f.rank limit ?`,
      )
      .all(fts, limit * 2) as typeof noteRows;
  } catch {
    // A query FTS can't parse finds nothing rather than failing the page.
    noteRows = [];
  }
  const mentionRows = noteRows.length
    ? (db.$client
        .prepare(
          `select nm.note_id as noteId, p.id, p.first_name as firstName, p.last_name as lastName
             from note_mentions nm join people p on p.id = nm.person_id
            where nm.note_id in (${noteRows.map(() => '?').join(',')}) and p.deleted_at is null`,
        )
        .all(...noteRows.map((n) => n.id)) as {
        noteId: string;
        id: string;
        firstName: string;
        lastName: string | null;
      }[])
    : [];
  const subjects = new Map<string, { id: string; name: string }>();
  const subjectIds = [...new Set(noteRows.map((n) => n.personId).filter((x): x is string => !!x))];
  if (subjectIds.length) {
    for (const p of db.$client
      .prepare(
        `select id, first_name as firstName, last_name as lastName from people
          where deleted_at is null and id in (${subjectIds.map(() => '?').join(',')})`,
      )
      .all(...subjectIds) as { id: string; firstName: string; lastName: string | null }[]) {
      subjects.set(p.id, { id: p.id, name: fullName(p) });
    }
  }
  for (const n of noteRows) {
    const who: { id: string; name: string }[] = [];
    const s = n.personId ? subjects.get(n.personId) : null;
    if (n.personId && !s) continue; // about someone in the trash
    if (s) who.push(s);
    for (const m of mentionRows) {
      if (m.noteId === n.id && !who.some((w) => w.id === m.id)) {
        who.push({ id: m.id, name: fullName(m) });
      }
    }
    out.push({
      kind: 'note',
      id: n.id,
      text: plain(n.body),
      at: new Date(n.at),
      people: who,
      why: matchedWords(n.body, terms),
      score: -n.rank,
    });
  }

  // Touch logs by plain text, newest first: recent talks answer best.
  const likeTerms = terms.slice(0, 12);
  const touchRows = db.$client
    .prepare(
      `select t.id, t.body, t.occurred_at as at from touches t
        where t.deleted_at is null and t.body is not null
          and (${likeTerms.map(() => 't.body like ?').join(' or ')})
        order by t.occurred_at desc limit ?`,
    )
    .all(...likeTerms.map((x) => `%${x.replace(/[%_]/g, '')}%`), limit) as {
    id: string;
    body: string;
    at: number;
  }[];
  for (const t of touchRows) {
    const who = (
      db.$client
        .prepare(
          `select p.id, p.first_name as firstName, p.last_name as lastName from touch_people tp
             join people p on p.id = tp.person_id where tp.touch_id = ? and p.deleted_at is null`,
        )
        .all(t.id) as { id: string; firstName: string; lastName: string | null }[]
    ).map((p) => ({ id: p.id, name: fullName(p) }));
    if (!who.length) continue;
    const words = matchedWords(t.body, terms);
    out.push({
      kind: 'touch',
      id: t.id,
      text: plain(t.body),
      at: new Date(t.at),
      people: who,
      why: words,
      score: (words?.split(',').length ?? 0) * 2,
    });
  }
  return out
    .sort((a, b) => b.score - a.score || b.at.getTime() - a.at.getTime())
    .slice(0, limit)
    .map(({ score: _s, ...h }) => h);
}

function matchedWords(body: string, terms: string[]): string | null {
  const low = body.toLowerCase();
  const hit = terms.filter((t) => low.includes(t.toLowerCase())).slice(0, 4);
  return hit.length ? `Mentions ${hit.map((h) => `“${h}”`).join(', ')}` : null;
}

/** The offline search: the question's words and related ones. */
export function looseSearch(db: Database, question: string, limit = 30): MeaningHit[] {
  return searchByTerms(db, meaningTerms(question), limit);
}
