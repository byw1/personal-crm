import { searchIndex, type Database, type SearchHit, type SearchKind } from '@crm/db';
import { formatFieldValue, fullName, type FieldKind } from '@crm/core/shared';

/** A search result ready to show: what it says, who it's about, when, and where it opens. */
export interface FoundItem {
  kind: SearchKind;
  id: string;
  /** Plain text, with the matched words between `MARK` characters. */
  text: string;
  /** Under it: "Call with Sam Reed". Null for people and companies. */
  about: string | null;
  at: string | null;
  href: string;
  match: SearchHit['match'];
}

/** Never typed, so they can't clash with what a note says. */
export const MARK: [string, string] = ['\u0002', '\u0003'];

const TOUCH: Record<string, string> = {
  call: 'Call',
  text: 'Text',
  meet: 'Met',
  video: 'Video call',
  email: 'Email',
  social: 'Message',
  other: 'In touch',
};

/** A line of markdown as plain text; mentions are stored as @[Name](id). */
const plain = (s: string) =>
  s
    .replace(/@\[([^\]\n]+)\]\([^)\n]*\)?/g, '$1')
    // A mention cut off at the start of the snippet.
    .replace(/\]\((per|co)_[^)\n]*\)?/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|\n)\s*(#+|[-*>])\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

const unmarked = (s: string) => s.replaceAll(MARK[0], '').replaceAll(MARK[1], '');

export function searchEverything(
  db: Database,
  q: string,
  opts: { limit?: number; kinds?: SearchKind[] } = {},
): FoundItem[] {
  const hits = searchIndex(db, q, { ...opts, marks: MARK });
  const names = parentNames(db, hits);
  const kinds = touchKinds(db, hits);
  const fields = fieldTexts(db, hits);
  return hits.map((h) => {
    const snippet = plain(h.snippet);
    const who = h.parentId ? names.get(h.parentId) : undefined;
    const base = h.parentId
      ? `/${h.parentId.startsWith('co_') ? 'companies' : 'people'}/${h.parentId}`
      : '/';
    const item = { kind: h.kind, id: h.id, at: h.at, match: h.match };
    switch (h.kind) {
      case 'person':
      case 'company': {
        // Matched on something else about them (a city, an email): say what.
        const extra = unmarked(snippet) !== h.title && snippet ? snippet : null;
        const href = `/${h.kind === 'person' ? 'people' : 'companies'}/${h.id}`;
        return { ...item, text: h.title, about: extra, href };
      }
      case 'field': {
        const value = fields.get(h.id) ?? '';
        // Something long: the part that matched, unless only the field's name did.
        const long = value.length > 100 && unmarked(snippet) !== h.title;
        return {
          ...item,
          text: `${h.title}: ${long ? snippet : value}`,
          about: who ?? null,
          href: `${base}#details`,
        };
      }
      case 'note':
        return {
          ...item,
          text: snippet || 'Note',
          about: who ? `Note on ${who}` : 'Note',
          href: `${base}#${h.id}`,
        };
      case 'touch': {
        const kind = TOUCH[kinds.get(h.id) ?? 'other'] ?? 'In touch';
        return {
          ...item,
          text: snippet,
          about: who ? `${kind}${kind === 'Met' ? '' : ' with'} ${who}` : kind,
          href: `${base}#${h.id}`,
        };
      }
      case 'reminder':
        return {
          ...item,
          text: h.title,
          about: who ? `Reminder for ${who}` : 'Reminder',
          href: `${base}#${h.id}`,
        };
      case 'email':
        return {
          ...item,
          text: h.title || 'No subject',
          about: who ? `Email with ${who}` : 'Email',
          href: base,
        };
      case 'point':
        return {
          ...item,
          text: snippet,
          about: who ? `To bring up with ${who}` : 'To bring up',
          href: base,
        };
    }
  });
}

function parentNames(db: Database, hits: SearchHit[]): Map<string, string> {
  const ids = [...new Set(hits.flatMap((h) => (h.parentId ? [h.parentId] : [])))];
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const json = JSON.stringify(ids);
  for (const p of db.$client
    .prepare(
      `select id, first_name as firstName, last_name as lastName from people
        where id in (select value from json_each(?))`,
    )
    .all(json) as { id: string; firstName: string; lastName: string | null }[]) {
    out.set(p.id, fullName(p));
  }
  for (const c of db.$client
    .prepare(`select id, name from companies where id in (select value from json_each(?))`)
    .all(json) as { id: string; name: string }[]) {
    out.set(c.id, c.name);
  }
  return out;
}

function touchKinds(db: Database, hits: SearchHit[]): Map<string, string> {
  const ids = hits.filter((h) => h.kind === 'touch').map((h) => h.id);
  if (!ids.length) return new Map();
  return new Map(
    db.$client
      .prepare(`select id, kind from touches where id in (select value from json_each(?))`)
      .raw()
      .all(JSON.stringify(ids)) as [string, string][],
  );
}

/** What custom fields hold, as people read it. */
function fieldTexts(db: Database, hits: SearchHit[]): Map<string, string> {
  const ids = hits.filter((h) => h.kind === 'field').map((h) => h.id);
  if (!ids.length) return new Map();
  const rows = db.$client
    .prepare(
      `select v.id, f.kind, v.value from custom_values v join custom_fields f on f.id = v.field_id
        where v.id in (select value from json_each(?))`,
    )
    .raw()
    .all(JSON.stringify(ids)) as [string, FieldKind, string][];
  return new Map(rows.map(([id, kind, value]) => [id, formatFieldValue(kind, value)]));
}

/** "Mar 3", with the year when it isn't this one. A bare day has no time zone to shift it. */
export function shortDay(at: string, now = new Date()): string {
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(at);
  const d = new Date(bare ? `${at}T00:00:00` : at);
  if (Number.isNaN(d.getTime())) return at;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}
