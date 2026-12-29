import { formatPartialDate, parsePartialDate } from './dates.js';

/**
 * Custom field values: turning what someone typed (or an import or the API
 * sent) into the one stored shape per kind, and back into something to read.
 */

export const FIELD_KINDS = ['text', 'number', 'date', 'link', 'choice', 'yesno'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export const FIELD_KIND_LABELS: Record<FieldKind, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  link: 'Link',
  choice: 'Pick from a list',
  yesno: 'Yes or no',
};

export const MAX_FIELD_NAME = 60;
export const MAX_FIELD_VALUE = 5000;
export const MAX_FIELD_OPTIONS = 100;

export interface FieldShape {
  kind: FieldKind;
  options: string[];
}

export type ParsedValue = { value: string | null } | { error: string };

const YES = new Set(['yes', 'y', 'true', '1', 'on']);
const NO = new Set(['no', 'n', 'false', '0', 'off']);

/** What to store for `raw`. Empty means "not filled in" (`value: null`). */
export function parseFieldValue(field: FieldShape, raw: string): ParsedValue {
  const v = raw.trim();
  if (!v) return { value: null };
  if (v.length > MAX_FIELD_VALUE) return { error: 'That’s too long. Put it in a note instead.' };
  switch (field.kind) {
    case 'text':
      return { value: v };
    case 'number': {
      // "1,200.50" is fine; "1,2" isn't a number we can be sure about.
      const plain = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v) ? v.replace(/,/g, '') : v;
      if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(plain)) return { error: `“${v}” isn’t a number.` };
      const n = Number(plain);
      // Past this, digits would be lost without a word (an ID typed as a number).
      if (Math.abs(n) > Number.MAX_SAFE_INTEGER) {
        return { error: 'That number is too long. Make this a text field instead.' };
      }
      // Plain digits, never 1e-7.
      return {
        value: n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 10 }),
      };
    }
    case 'date': {
      const day = parsePartialDate(v);
      return day?.length === 10 ? { value: day } : { error: 'Write the date as 2026-12-31.' };
    }
    case 'link': {
      const url = safeLink(v);
      return url ? { value: url } : { error: `“${v}” isn’t a web address.` };
    }
    case 'choice': {
      const hit = field.options.find((o) => o.toLowerCase() === v.toLowerCase());
      return hit
        ? { value: hit }
        : { error: `“${v}” isn’t one of the choices: ${field.options.join(', ')}.` };
    }
    case 'yesno': {
      const l = v.toLowerCase();
      if (YES.has(l)) return { value: 'yes' };
      if (NO.has(l)) return { value: 'no' };
      return { error: 'Answer yes or no.' };
    }
  }
}

/** A web address as a full http(s) URL, or null. Never `javascript:` and the like. */
function safeLink(v: string): string | null {
  if (/\s/.test(v)) return null;
  const full = /^https?:\/\//i.test(v)
    ? v
    : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(v)
      ? ''
      : `https://${v}`;
  try {
    const u = new URL(full);
    return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? full : null;
  } catch {
    return null;
  }
}

/** A stored value as people read it: `Yes`, `Jun 14, 2026`, `1,200`. */
export function formatFieldValue(kind: FieldKind, value: string): string {
  switch (kind) {
    case 'yesno':
      return value === 'yes' ? 'Yes' : value === 'no' ? 'No' : value;
    case 'date':
      return formatPartialDate(value) ?? value;
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 10 }) : value;
    }
    case 'link':
      return value.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
    default:
      return value;
  }
}

/** Choices typed as "Vegan, Vegetarian" or one a line; no blanks or repeats. */
export function parseOptions(text: string): string[] {
  const seen = new Map<string, string>();
  for (const part of text.split(/[,\n]/)) {
    const o = part.trim();
    if (o && !seen.has(o.toLowerCase())) seen.set(o.toLowerCase(), o);
  }
  return [...seen.values()];
}
