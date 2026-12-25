import { encodeRules, parseRules } from './people-rules';

/**
 * The People list's filters, as they appear in its URL. Smart lists are saved
 * copies of this query string, so this is the one place that says which keys
 * mean something. Safe to import from client components.
 */

export const PEOPLE_QUERY_KEYS = [
  'q',
  'circle',
  'tag',
  'city',
  'company',
  'starred',
  'health',
  'touched',
  'added',
  'archived',
  'rules',
  'sort',
] as const;

export type PeopleQueryKey = (typeof PEOPLE_QUERY_KEYS)[number];
export type PeopleQuery = Partial<Record<PeopleQueryKey, string>>;

/** Keep only known keys with non-empty values, in a stable order. */
export function cleanPeopleQuery(
  input: string | URLSearchParams | Record<string, unknown>,
): string {
  const src =
    typeof input === 'string'
      ? new URLSearchParams(input.replace(/^.*\?/, ''))
      : input instanceof URLSearchParams
        ? input
        : new URLSearchParams(
            Object.entries(input).flatMap(([k, v]) =>
              typeof v === 'string' ? [[k, v] as [string, string]] : [],
            ),
          );
  const out = new URLSearchParams();
  for (const key of PEOPLE_QUERY_KEYS) {
    let v = src.get(key)?.trim();
    if (key === 'rules' && v) {
      const rules = parseRules(v);
      v = rules ? encodeRules(rules) : '';
    }
    if (v) out.set(key, v);
  }
  return out.toString();
}

export function parsePeopleQuery(query: string): PeopleQuery {
  const sp = new URLSearchParams(cleanPeopleQuery(query));
  return Object.fromEntries(sp.entries()) as PeopleQuery;
}

/** True when the query narrows the list (sort alone doesn't count). */
export function isFiltered(q: PeopleQuery): boolean {
  return PEOPLE_QUERY_KEYS.some((k) => k !== 'sort' && !!q[k]);
}

export const peopleHref = (query: string) => (query ? `/people?${query}` : '/people');
