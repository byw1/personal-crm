/** Names, contact details and relationships: small rules shared by the UI, import and tests. */

export interface NameParts {
  firstName: string;
  lastName?: string | null;
  nickname?: string | null;
}

/** "Sarah Lindqvist". */
export function fullName(p: NameParts): string {
  return [p.firstName, p.lastName]
    .filter((s) => s && s.trim())
    .join(' ')
    .trim();
}

/** What to call them in a sentence: the nickname if there is one. */
export function shortName(p: NameParts): string {
  return p.nickname?.trim() || p.firstName.trim();
}

export function initials(p: NameParts): string {
  const a = p.firstName.trim()[0] ?? '';
  const b = p.lastName?.trim()[0] ?? '';
  return (a + b).toUpperCase() || '?';
}

/** Split "Sarah van der Berg" into first "Sarah", last "van der Berg". */
export function splitName(name: string): { firstName: string; lastName: string | null } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: null };
  const [first, ...rest] = parts;
  return { firstName: first!, lastName: rest.length ? rest.join(' ') : null };
}

// ─── Contact methods ──────────────────────────────────────────────────────────

export type ContactKind = 'email' | 'phone' | 'url' | 'social' | 'address' | 'other';

/** A form of the value that two copies of the same detail share, for lookups and dedupe. */
export function normalizeContact(kind: ContactKind, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  switch (kind) {
    case 'email':
      return v.toLowerCase();
    case 'phone': {
      const digits = v.replace(/[^\d+]/g, '');
      const plus = digits.startsWith('+');
      const only = digits.replace(/\D/g, '');
      // Compare on the last 10 digits so "+1 512…" and "(512)…" match.
      return only.length > 10 && !plus ? only.slice(-10) : plus ? `+${only}` : only;
    }
    case 'url':
    case 'social':
      return v
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .replace(/\/+$/, '');
    default:
      return v.toLowerCase().replace(/\s+/g, ' ');
  }
}

/** Guess the kind of a pasted detail. */
export function guessContactKind(value: string): ContactKind {
  const v = value.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'email';
  if (/^\+?[\d\s().-]{7,}$/.test(v)) return 'phone';
  if (/^(https?:\/\/)?(www\.)?(linkedin|twitter|x|instagram|github|threads|bsky)\./i.test(v))
    return 'social';
  if (/^(https?:\/\/|www\.)\S+$/i.test(v) || /^[\w-]+(\.[\w-]+)+\/?\S*$/.test(v)) return 'url';
  return 'other';
}

/** A link to open the detail with, when there is one. */
export function contactHref(kind: ContactKind, value: string): string | null {
  const v = value.trim();
  switch (kind) {
    case 'email':
      return `mailto:${v}`;
    case 'phone':
      return `tel:${v.replace(/[^\d+]/g, '')}`;
    case 'url':
    case 'social':
      return /^https?:\/\//i.test(v) ? v : `https://${v}`;
    case 'address':
      return `https://maps.apple.com/?q=${encodeURIComponent(v)}`;
    default:
      return null;
  }
}

/** `stripe.com` from "https://www.Stripe.com/about" or "sarah@stripe.com". */
export function domainOf(input: string | null | undefined): string | null {
  if (!input) return null;
  const v = input.trim().toLowerCase();
  const at = v.lastIndexOf('@');
  const host = (at >= 0 ? v.slice(at + 1) : v)
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#:]/)[0];
  return host && /\.[a-z]{2,}$/.test(host) ? host : null;
}

// ─── Relationships ────────────────────────────────────────────────────────────

export const RELATIONSHIP_KINDS = [
  'partner',
  'spouse',
  'child',
  'parent',
  'sibling',
  'friend',
  'colleague',
  'other',
] as const;
export type RelationshipKind = (typeof RELATIONSHIP_KINDS)[number];

const INVERSE: Record<RelationshipKind, RelationshipKind> = {
  partner: 'partner',
  spouse: 'spouse',
  child: 'parent',
  parent: 'child',
  sibling: 'sibling',
  friend: 'friend',
  colleague: 'colleague',
  other: 'other',
};

/** "B is A's child" read from B's side: "A is B's parent". */
export const inverseRelationship = (kind: RelationshipKind): RelationshipKind => INVERSE[kind];

export const RELATIONSHIP_LABELS: Record<RelationshipKind, string> = {
  partner: 'Partner',
  spouse: 'Spouse',
  child: 'Child',
  parent: 'Parent',
  sibling: 'Sibling',
  friend: 'Friend',
  colleague: 'Colleague',
  other: 'Other',
};
