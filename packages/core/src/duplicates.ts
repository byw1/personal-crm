/**
 * Finding people who are probably the same person: they share an email,
 * phone or profile link, or they have the same name. Pure, so it runs on
 * whatever rows the caller loads.
 */
import { normalizeContact } from './people.js';
import { phoneKey } from './contacts.js';

export interface DedupePerson {
  id: string;
  firstName: string;
  lastName: string | null;
  nickname?: string | null;
  contacts: { kind: string; value: string }[];
}

export interface DuplicatePair {
  a: string;
  b: string;
  /** What they share, in words: "Same email sam@x.io", "Same name". */
  reasons: string[];
  /** Strong = a shared email, phone or profile. Name-only matches are weaker. */
  strength: 'strong' | 'name';
}

/**
 * Lowercase, no accents, single spaces: "José  García" → "jose garcia".
 * Letters of every alphabet stay, or everyone written in Cyrillic or Chinese
 * would share one empty key.
 */
export function nameKey(first: string, last: string | null | undefined): string {
  return `${first} ${last ?? ''}`
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Both orderings of a pair map to this, for remembering "not a duplicate". */
export const duplicatePairKey = pairKey;

export function findDuplicates(people: DedupePerson[]): DuplicatePair[] {
  const byKey = new Map<string, { label: string; ids: string[] }>();
  const add = (key: string, label: string, id: string) => {
    const entry = byKey.get(key) ?? { label, ids: [] };
    if (!entry.ids.includes(id)) entry.ids.push(id);
    byKey.set(key, entry);
  };
  for (const p of people) {
    for (const c of p.contacts) {
      if (c.kind === 'email') {
        const n = normalizeContact('email', c.value);
        if (n) add(`email:${n}`, `Same email ${c.value.trim()}`, p.id);
      } else if (c.kind === 'phone') {
        const k = phoneKey(c.value);
        if (k) add(`phone:${k}`, `Same phone ${c.value.trim()}`, p.id);
      } else if (c.kind === 'social' || c.kind === 'url') {
        const n = normalizeContact('url', c.value);
        // A bare domain ("stripe.com") is shared by colleagues; only profiles count.
        if (n && n.includes('/')) add(`url:${n}`, `Same profile ${n}`, p.id);
      }
    }
    const nk = nameKey(p.firstName, p.lastName);
    // A first name alone ("Sam") is too common to mean anything.
    if (p.lastName?.trim() && nk.includes(' ')) add(`name:${nk}`, 'Same name', p.id);
  }

  const pairs = new Map<string, DuplicatePair>();
  for (const [key, { label, ids }] of byKey) {
    // A detail shared by many people (an office line) isn't evidence.
    if (ids.length < 2 || ids.length > 6) continue;
    const strong = !key.startsWith('name:');
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const k = pairKey(ids[i]!, ids[j]!);
        const [a, b] = k.split('|') as [string, string];
        const pair = pairs.get(k) ?? { a, b, reasons: [], strength: 'name' as const };
        if (!pair.reasons.includes(label)) pair.reasons.push(label);
        if (strong) pair.strength = 'strong';
        pairs.set(k, pair);
      }
    }
  }
  return [...pairs.values()].sort(
    (x, y) =>
      (x.strength === y.strength ? 0 : x.strength === 'strong' ? -1 : 1) ||
      y.reasons.length - x.reasons.length,
  );
}
