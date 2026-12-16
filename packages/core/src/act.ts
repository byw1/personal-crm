/**
 * Commands you type into ⌘K that change many people at once:
 * "snooze all Network till January", "tag everyone at Stripe fintech",
 * "move everyone in Austin to Close", "set cadence for Inner to 2 weeks".
 *
 * Pure parsing against the names the CRM has (`ActVocabulary`), so
 * "Network" is read as a circle and "Stripe" as a company. The server finds
 * who matches, shows a preview with the count, and runs it with Undo.
 */

import { WHEN, whenToDay } from './capture.js';
import { addDays, addMonths } from './checkin.js';
import { parseDay } from './dates.js';

export type ActVerb =
  | 'snooze'
  | 'unsnooze'
  | 'tag'
  | 'untag'
  | 'circle'
  | 'cadence'
  | 'archive'
  | 'unarchive'
  | 'star'
  | 'unstar';

export interface ActTarget {
  all?: boolean;
  circle?: string;
  company?: string;
  city?: string;
  tag?: string;
  list?: string;
  due?: boolean;
  starred?: boolean;
  neverTouched?: boolean;
}

export interface ActCommand {
  verb: ActVerb;
  target: ActTarget;
  /** snooze: the day they come back. */
  until?: string;
  /** tag / untag. */
  tag?: string;
  /** circle: the circle to move them to ("none" for no circle). */
  circle?: string;
  /** cadence: days (0 = never nudge). */
  cadenceDays?: number;
}

export interface ActVocabulary {
  circles: string[];
  companies: string[];
  cities: string[];
  tags: string[];
  lists: string[];
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * A day from words: "tomorrow", "next week", "in 2 weeks", "2 weeks",
 * "Friday", "January", "Jan 15", "end of month", "2027-01-05". Always after
 * today. Null when it can't tell.
 */
export function parseWhenWords(input: string, today: string): string | null {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/^(?:until|till|til|to|for|on|by|in)\s+/, '')
    .replace(/[.!]$/, '');
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return parseDay(s) && s > today ? s : null;
  if (/^(?:the\s+)?end\s+of\s+(?:the\s+)?month$/.test(s)) {
    const first = addMonths(`${today.slice(0, 7)}-01`, 1);
    return addDays(first, -1) > today ? addDays(first, -1) : addMonths(addDays(first, -1), 1);
  }
  if (/^(?:the\s+)?(?:new\s+year|next\s+year)$/.test(s))
    return `${Number(today.slice(0, 4)) + 1}-01-01`;
  // Month, optionally with a day: "january", "jan 15", "15 january".
  const mm =
    /^(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([a-z]{3,9})\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?)?$/.exec(s);
  if (mm) {
    const idx = MONTHS.findIndex(
      (m) => m === mm[2] || (mm[2]!.length >= 3 && m.startsWith(mm[2]!)),
    );
    if (idx >= 0) {
      const dayNum = Number(mm[1] ?? mm[3] ?? 1);
      let year = Number(today.slice(0, 4));
      const pad = (n: number) => String(n).padStart(2, '0');
      let day = `${year}-${pad(idx + 1)}-${pad(dayNum)}`;
      if (!parseDay(day)) return null;
      if (day <= today) {
        year++;
        day = `${year}-${pad(idx + 1)}-${pad(dayNum)}`;
      }
      return parseDay(day) ? day : null;
    }
  }
  // "2 weeks", "a month" without "in".
  const bare =
    /^(\d+|an?|one|two|three|four|five|six|a couple(?: of)?|a few)\s+(days?|weeks?|months?)$/.exec(
      s,
    );
  const m = new RegExp(`^${WHEN}$`, 'i').exec(bare ? `in ${s}` : s);
  if (m?.groups) return whenToDay(m.groups, today);
  return null;
}

/** "2 weeks" → 14, "monthly" → 30, "never" → 0. */
export function parseCadenceWords(input: string): number | null {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/^(?:to|at|of|every|=)\s+/, '')
    .replace(/^every\s+/, '');
  if (/^(?:never|none|off|no cadence|no check-?ins)$/.test(s)) return 0;
  const named: Record<string, number> = {
    weekly: 7,
    week: 7,
    biweekly: 14,
    fortnightly: 14,
    fortnight: 14,
    monthly: 30,
    month: 30,
    quarterly: 90,
    quarter: 90,
    yearly: 365,
    annually: 365,
    year: 365,
  };
  if (named[s]) return named[s]!;
  const m =
    /^(\d+|an?|one|two|three|four|five|six|eight|ten|twelve)\s*(d|days?|w|wks?|weeks?|m|mos?|months?|y|years?)$/.exec(
      s,
    );
  if (!m) return null;
  const words: Record<string, number> = {
    a: 1,
    an: 1,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    eight: 8,
    ten: 10,
    twelve: 12,
  };
  const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : words[m[1]!]!;
  const u = m[2]!;
  const days = u.startsWith('d')
    ? n
    : u.startsWith('w')
      ? n * 7
      : u.startsWith('m')
        ? n * 30
        : n * 365;
  return days > 0 && days <= 3650 ? days : null;
}

// ─── Parsing ──────────────────────────────────────────────────────────────────

const VERBS: [RegExp, ActVerb][] = [
  [/^(?:snooze|pause|mute|hide)\b/, 'snooze'],
  [/^(?:unsnooze|wake(?:\s+up)?|unmute|unpause)\b/, 'unsnooze'],
  [/^(?:untag|remove\s+tag|remove\s+the\s+tag|drop\s+tag)\b/, 'untag'],
  [/^(?:tag|label|add\s+tag)\b/, 'tag'],
  [/^(?:move|put)\b/, 'circle'],
  [/^(?:set\s+(?:the\s+)?cadence|cadence|check\s+in\s+with)\b/, 'cadence'],
  [/^unarchive\b/, 'unarchive'],
  [/^archive\b/, 'archive'],
  [/^unstar\b/, 'unstar'],
  [/^(?:star|favorite|favourite)\b/, 'star'],
];

interface Tok {
  raw: string;
  low: string;
}

const tokenize = (s: string): Tok[] =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => ({ raw, low: raw.toLowerCase().replace(/[,.;:!?]+$/, '') }));

/** The longest phrase in `phrases` starting at token `i`, case-insensitive. */
function longest(toks: Tok[], i: number, phrases: string[]): { value: string; len: number } | null {
  let best: { value: string; len: number } | null = null;
  for (const p of phrases) {
    const words = p.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length || i + words.length > toks.length) continue;
    if (words.every((w, k) => toks[i + k]!.low === w.replace(/[,.;:!?]+$/, ''))) {
      if (!best || words.length > best.len) best = { value: p, len: words.length };
    }
  }
  return best;
}

const EVERYONE = new Set(['everyone', 'everybody', 'all', 'people', 'contacts', 'folks']);
const NOISE = new Set([
  'the',
  'of',
  'my',
  'circle',
  'people',
  'contacts',
  'folks',
  'who',
  'are',
  'is',
]);

/**
 * Read who a command is about from `toks` starting at `i`. Returns the
 * target and where it stopped. `stopWords` end the target ("to", "till").
 */
function readTarget(
  toks: Tok[],
  start: number,
  v: ActVocabulary,
  stopWords: Set<string>,
): { target: ActTarget; next: number } {
  const target: ActTarget = {};
  let i = start;
  let any = false;
  while (i < toks.length) {
    const t = toks[i]!.low;
    if (stopWords.has(t)) break;
    if (EVERYONE.has(t) || NOISE.has(t)) {
      if (EVERYONE.has(t)) target.all = true;
      i++;
      continue;
    }
    if (t === 'due' || t === 'overdue') {
      target.due = true;
      any = true;
      i++;
      continue;
    }
    if (t === 'starred' || t === 'favorites' || t === 'favourites') {
      target.starred = true;
      any = true;
      i++;
      continue;
    }
    if (t === 'never' && /^(?:touched|contacted|talked|reached)/.test(toks[i + 1]?.low ?? '')) {
      target.neverTouched = true;
      any = true;
      i += 2;
      if (toks[i]?.low === 'to') i++;
      continue;
    }
    if ((t === 'at' || t === 'from' || t === 'working') && i + 1 < toks.length) {
      const j = t === 'working' && toks[i + 1]?.low === 'at' ? i + 2 : i + 1;
      const co = longest(toks, j, v.companies);
      if (co) {
        target.company = co.value;
        any = true;
        i = j + co.len;
        continue;
      }
      if (t === 'from') {
        const city = longest(toks, j, v.cities);
        if (city) {
          target.city = city.value;
          any = true;
          i = j + city.len;
          continue;
        }
      }
      break;
    }
    if ((t === 'in' || t === 'on') && i + 1 < toks.length) {
      const k = toks[i + 1]!.low === 'the' ? i + 2 : i + 1;
      const c = longest(toks, k, v.circles);
      if (c) {
        target.circle = c.value;
        any = true;
        i = k + c.len;
        continue;
      }
      const city = longest(toks, k, v.cities);
      if (city) {
        target.city = city.value;
        any = true;
        i = k + city.len;
        continue;
      }
      const list = longest(toks, k, v.lists);
      if (list) {
        target.list = list.value;
        any = true;
        i = k + list.len;
        continue;
      }
      break;
    }
    if ((t === 'tagged' || t === 'with') && i + 1 < toks.length) {
      const k = toks[i + 1]!.low === 'tag' ? i + 2 : i + 1;
      const tag = longest(toks, k, v.tags);
      if (tag) {
        target.tag = tag.value;
        any = true;
        i = k + tag.len;
        continue;
      }
      break;
    }
    if (t.startsWith('#')) {
      const tag = v.tags.find((x) => x.toLowerCase() === t.slice(1));
      if (tag) {
        target.tag = tag;
        any = true;
        i++;
        continue;
      }
    }
    if (t === 'list' || t === 'smart') {
      i++;
      continue;
    }
    // A bare circle or list name: "snooze Network", "archive Old coworkers".
    const c = longest(toks, i, v.circles);
    if (c && !target.circle) {
      target.circle = c.value;
      any = true;
      i += c.len;
      continue;
    }
    const list = longest(toks, i, v.lists);
    if (list && !target.list) {
      target.list = list.value;
      any = true;
      i += list.len;
      continue;
    }
    break;
  }
  if (!any && target.all) return { target: { all: true }, next: i };
  return { target: any ? (delete target.all, target) : {}, next: i };
}

const hasTarget = (t: ActTarget) => Object.keys(t).length > 0;

/**
 * Read a command, or null when the text isn't one (so the palette can treat
 * it as a search instead).
 */
export function parseAct(input: string, today: string, v: ActVocabulary): ActCommand | null {
  const text = input.trim().replace(/\s+/g, ' ');
  if (text.length < 5 || text.length > 200) return null;
  const low = text.toLowerCase();
  const hit = VERBS.find(([re]) => re.test(low));
  if (!hit) return null;
  const verb = hit[1];
  const verbLen = (hit[0].exec(low)?.[0] ?? '').split(' ').length;
  const toks = tokenize(text);
  const after = verbLen;

  switch (verb) {
    case 'snooze': {
      const { target, next } = readTarget(
        toks,
        after,
        v,
        new Set(['until', 'till', 'til', 'to', 'for', 'until:', 'through', 'by']),
      );
      if (!hasTarget(target)) return null;
      const rest = toks
        .slice(next)
        .map((x) => x.raw)
        .join(' ');
      const until = parseWhenWords(rest, today);
      if (!until) return null;
      return { verb, target, until };
    }
    case 'unsnooze':
    case 'archive':
    case 'unarchive':
    case 'star':
    case 'unstar': {
      const { target, next } = readTarget(toks, after, v, new Set());
      if (!hasTarget(target) || next < toks.length) return null;
      return { verb, target };
    }
    case 'tag':
    case 'untag': {
      // "tag everyone at Stripe fintech", "tag Network as investor", "untag fintech from Inner".
      const fromForm = /^(?:untag|remove(?:\s+the)?\s+tag|drop\s+tag)\s+(.+?)\s+from\s+(.+)$/i.exec(
        text,
      );
      if (verb === 'untag' && fromForm) {
        const { target, next } = readTarget(tokenize(fromForm[2]!), 0, v, new Set());
        if (!hasTarget(target) || next < tokenize(fromForm[2]!).length) return null;
        const tag = cleanTag(fromForm[1]!);
        return tag ? { verb, target, tag } : null;
      }
      const { target, next } = readTarget(toks, after, v, new Set(['as', 'with', 'tag']));
      if (!hasTarget(target)) return null;
      let k = next;
      while (k < toks.length && ['as', 'with', 'tag', 'tagged'].includes(toks[k]!.low)) k++;
      const tag = cleanTag(
        toks
          .slice(k)
          .map((x) => x.raw)
          .join(' '),
      );
      return tag ? { verb, target, tag } : null;
    }
    case 'circle': {
      // "move everyone in Austin to Close", "put Stripe people in Network".
      const stops = /^move\b/.test(low) ? ['to', 'into'] : ['to', 'into', 'in'];
      const { target, next } = readTarget(toks, after, v, new Set(stops));
      if (!hasTarget(target)) return null;
      let k = next;
      while (k < toks.length && ['to', 'into', 'in', 'the'].includes(toks[k]!.low)) k++;
      const restToks = toks.slice(k);
      if (!restToks.length) return null;
      if (/^(?:no circle|none|no circles)$/i.test(restToks.map((x) => x.low).join(' '))) {
        return { verb, target, circle: 'none' };
      }
      const c = longest(restToks, 0, v.circles);
      if (!c) return null;
      if (c.len < restToks.length && !/^(?:circle)$/.test(restToks[c.len]!.low)) return null;
      return { verb, target, circle: c.value };
    }
    case 'cadence': {
      // "set cadence for Inner to 2 weeks", "cadence of everyone at Stripe monthly".
      let k = after;
      while (k < toks.length && ['for', 'of', 'on'].includes(toks[k]!.low)) k++;
      const { target, next } = readTarget(toks, k, v, new Set(['to', 'every', 'at', '=']));
      if (!hasTarget(target)) return null;
      const days = parseCadenceWords(
        toks
          .slice(next)
          .map((x) => x.raw)
          .join(' '),
      );
      if (days === null) return null;
      return { verb, target, cadenceDays: days };
    }
  }
  return null;
}

function cleanTag(s: string): string | null {
  const t = s
    .trim()
    .replace(/^#/, '')
    .replace(/^["“'](.*)["”']$/, '$1')
    .replace(/[.!?]+$/, '')
    .trim();
  return t && t.length <= 60 ? t : null;
}

/** Words that start a command, for the palette's hint. */
export const ACT_EXAMPLES = [
  'snooze all Network till January',
  'tag everyone at Stripe fintech',
  'move everyone in Austin to Close',
  'set cadence for Inner to 2 weeks',
  'star everyone tagged investor',
  'wake up everyone in Inner',
];

/** Does this look like the start of a command (for showing examples)? */
export function looksLikeAct(input: string): boolean {
  return VERBS.some(([re]) => re.test(input.trim().toLowerCase()));
}
