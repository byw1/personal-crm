/**
 * @mentions in markdown notes.
 *
 * Stored in the note body as `@[Display Name](per_xxx)` (or `co_xxx` for a
 * company): readable as plain text, unambiguous to parse, and the name in the
 * token keeps the note readable even after the person is deleted.
 */

export interface Mention {
  name: string;
  id: string;
  kind: 'person' | 'company';
}

const TOKEN = /@\[([^\]\n]{1,120})\]\(((?:per|co)_[a-z0-9]{6,40})\)/g;

export function parseMentions(body: string): Mention[] {
  const seen = new Set<string>();
  const out: Mention[] = [];
  for (const m of body.matchAll(TOKEN)) {
    const id = m[2]!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ name: m[1]!, id, kind: id.startsWith('per_') ? 'person' : 'company' });
  }
  return out;
}

/** The token to insert for a mention. Brackets in names are dropped so the token stays parseable. */
export function mentionToken(name: string, id: string): string {
  return `@[${name.replace(/[[\]()\n]/g, '').trim()}](${id})`;
}

/**
 * Turn tokens into ordinary markdown links (`[@Name](/people/per_x)`) for
 * rendering. `hrefFor` decides where each mention points.
 */
export function mentionsToLinks(
  body: string,
  hrefFor: (m: Mention) => string = (m) =>
    m.kind === 'person' ? `/people/${m.id}` : `/companies/${m.id}`,
): string {
  return body.replace(TOKEN, (_all, name: string, id: string) => {
    const mention: Mention = { name, id, kind: id.startsWith('per_') ? 'person' : 'company' };
    return `[@${name}](${hrefFor(mention)})`;
  });
}

/** Plain text, for previews and search snippets: `@[Sam](per_1)` → `@Sam`. */
export function mentionsToText(body: string): string {
  return body.replace(TOKEN, (_all, name: string) => `@${name}`);
}

/** If the caret sits in an `@query` being typed, return the query and where it starts. */
export function activeMentionQuery(
  text: string,
  caret: number,
): { query: string; start: number } | null {
  const before = text.slice(0, caret);
  const m = /(^|[\s(])@([\p{L}\p{N}][\p{L}\p{N} .'-]{0,40})?$/u.exec(before);
  if (!m) return null;
  const query = m[2] ?? '';
  if (query.endsWith('  ')) return null;
  return { query, start: caret - query.length - 1 };
}
