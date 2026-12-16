/**
 * Quick capture: read one line like "Coffee with Sarah from Stripe, follow
 * up in 2 weeks" and pull out who, how, where they work and when to follow
 * up. Pure parsing; matching names to people happens on the server.
 */

import { addDays, addMonths, weekday } from './checkin.js';
import { parseMentions } from './mentions.js';

export type CaptureTouchKind = 'call' | 'text' | 'meet' | 'video' | 'email';

export interface CaptureName {
  /** As written: "Sarah", "Sarah Chen". */
  text: string;
  firstName: string;
  lastName: string | null;
}

export interface ParsedCapture {
  /** The whole line, kept as the note or touch text. */
  text: string;
  /** How you were in touch, if the line says (coffee → meet, called → call…). Null: just a note. */
  kind: CaptureTouchKind | null;
  names: CaptureName[];
  /** People picked with @mentions, already known by id. */
  mentionIds: string[];
  company: string | null;
  followUp: { dueOn: string; title: string | null } | null;
}

const KIND_WORDS: [RegExp, CaptureTouchKind][] = [
  [/\b(zoom|facetime|video ?call|google meet|teams call)\b/i, 'video'],
  [/\b(call(ed)?|phoned?|rang|phone call|spoke on the phone)\b/i, 'call'],
  [/\b(text(ed)?|messaged|whatsapp(ed)?|imessage[d]?|dm(ed|'d)?|signal(ed)?)\b/i, 'text'],
  [/\b(e-?mail(ed)?|wrote to)\b/i, 'email'],
  [
    /\b(coffee|lunch|dinner|breakfast|brunch|drinks?|beers?|met|meet|meeting|saw|caught up|hung out|walk|hike|visited|ran into|party|wedding)\b/i,
    'meet',
  ],
];

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  couple: 2,
  'a couple': 2,
  'a couple of': 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  few: 3,
  'a few': 3,
};

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** A "when" phrase: in 2 weeks, tomorrow, next month, Friday. Groups feed `whenToDay`. */
export const WHEN =
  '(?:in\\s+(?<n>\\d+|an?|one|two|three|four|five|six|(?:a\\s+)?couple(?:\\s+of)?|(?:a\\s+)?few)\\s+(?<unit>days?|weeks?|months?)' +
  '|(?<tomorrow>tomorrow)|next\\s+(?<next>week|month|' +
  WEEKDAYS.join('|') +
  ')|(?:on\\s+)?(?<wd>' +
  WEEKDAYS.join('|') +
  '))';

// "follow up in 2 weeks", "remind me to send the deck next week", "check in tomorrow"
const FOLLOW_UP = new RegExp(
  '(?:^|[,.;]\\s*|\\s+(?:and|then)\\s+|\\s+)' +
    '(?:(?:remind me|reminder)(?:\\s+to\\s+(?<todo>.+?))?|follow[\\s-]?up(?:\\s+(?:with|on)\\s+[^,.;]+?)?|check\\s+in|ping\\s+(?:her|him|them)|reach\\s+out)' +
    '\\s+' +
    WHEN +
    '(?:\\s+to\\s+(?<todo2>[^,.;]+))?\\s*[.!]?\\s*$',
  'i',
);

export function whenToDay(g: Record<string, string | undefined>, today: string): string | null {
  if (g.tomorrow) return addDays(today, 1);
  if (g.n && g.unit) {
    const raw = g.n.toLowerCase().replace(/\s+/g, ' ');
    const n = /^\d+$/.test(raw) ? Number(raw) : (NUMBER_WORDS[raw] ?? 1);
    const unit = g.unit.toLowerCase();
    if (unit.startsWith('day')) return addDays(today, n);
    if (unit.startsWith('week')) return addDays(today, 7 * n);
    return addMonths(today, n);
  }
  const target = (g.next ?? g.wd)?.toLowerCase();
  if (target === 'week') return addDays(today, (8 - weekday(today)) % 7 || 7);
  if (target === 'month') return addMonths(today, 1);
  if (target) {
    const want = WEEKDAYS.indexOf(target);
    // "Friday" and "next Friday" both mean the coming one; never today.
    return addDays(today, (want - weekday(today) + 7) % 7 || 7);
  }
  return null;
}

const NAME_WORD = "[A-Z][\\p{L}'’-]*";
const NAME = `${NAME_WORD}(?:\\s+(?:${NAME_WORD}))?`;
const STOP_WORDS = new Set([
  'I',
  'We',
  'The',
  'A',
  'An',
  'My',
  'Our',
  'Today',
  'Tomorrow',
  'Yesterday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
  'Zoom',
  'FaceTime',
]);

function splitName(text: string): CaptureName | null {
  const parts = text.trim().split(/\s+/);
  if (!parts[0] || STOP_WORDS.has(parts[0])) return null;
  return { text: parts.join(' '), firstName: parts[0], lastName: parts.slice(1).join(' ') || null };
}

/** Names after "with", or straight after a leading verb ("Called Sarah", "Texted Tom Lee"). */
function findNames(text: string): CaptureName[] {
  const out: CaptureName[] = [];
  const add = (list: string) => {
    for (const piece of list.split(/\s*(?:,|\band\b|&)\s*/)) {
      const m = new RegExp(`^(${NAME})`, 'u').exec(piece.trim());
      const n = m ? splitName(m[1]!) : null;
      if (n && !out.some((o) => o.text.toLowerCase() === n.text.toLowerCase())) out.push(n);
    }
  };
  const withRe = new RegExp(`\\bwith\\s+((?:${NAME})(?:\\s*(?:,|and|&)\\s*(?:${NAME}))*)`, 'gu');
  for (const m of text.matchAll(withRe)) add(m[1]!);
  if (out.length === 0) {
    const lead = new RegExp(
      `^(?:called|phoned|texted|messaged|emailed|e-mailed|met|saw|visited|facetimed|zoomed|dm'?d|pinged|caught up with|ran into)\\s+((?:${NAME})(?:\\s*(?:,|and|&)\\s*(?:${NAME}))*)`,
      'iu',
    );
    const m = lead.exec(text.trim());
    if (m) add(m[1]!);
  }
  return out;
}

/**
 * "from Stripe" is always a company. "at Stripe" is too, unless you met up,
 * where "at" is usually the place ("dinner with Ana at Nopa").
 */
function findCompany(text: string, kind: CaptureTouchKind | null): string | null {
  const words = kind === 'meet' ? 'from' : 'from|at';
  const m = new RegExp(
    `\\b(?:${words})\\s+((?:[A-Z0-9][\\w&.'’-]*)(?:\\s+[A-Z0-9][\\w&.'’-]*){0,3})`,
    'u',
  ).exec(text);
  if (!m) return null;
  const name = m[1]!.replace(/[.,;]+$/, '');
  if (STOP_WORDS.has(name.split(/\s+/)[0]!)) return null;
  return name;
}

/** "Priya Raman is moving to Austin": a note that starts with who it's about. */
function leadingSubject(text: string): CaptureName | null {
  const m = new RegExp(
    `^(${NAME})(?:’s|'s|\\s+(?:is|was|has|had|just|got|moved|moves|started|left|joined|said|says|wants|mentioned|loves|likes|hates|needs|asked|told|lives|works|turns|turned|and|will|can|might))\\b`,
    'u',
  ).exec(text.trim());
  return m ? splitName(m[1]!) : null;
}

export function parseCapture(input: string, today: string): ParsedCapture {
  const text = input.replace(/\s+/g, ' ').trim();
  // "w/ Sarah" reads as "with Sarah" for matching; the saved text keeps what was typed.
  const expand = (s: string) => s.replace(/\bw\/\s*/gi, 'with ');
  let rest = text;
  let followUp: ParsedCapture['followUp'] = null;

  const fu = FOLLOW_UP.exec(text);
  if (fu?.groups) {
    const dueOn = whenToDay(fu.groups, today);
    if (dueOn) {
      const todo = (fu.groups.todo ?? fu.groups.todo2 ?? '').trim().replace(/[.!]$/, '');
      followUp = { dueOn, title: todo ? todo[0]!.toUpperCase() + todo.slice(1) : null };
      rest = text.slice(0, fu.index).trim();
    }
  }

  // Mention tokens stand in for names; strip them before looking for plain names.
  const mentions = parseMentions(rest).filter((m) => m.kind === 'person');
  const plain = expand(rest).replace(/@\[[^\]]*\]\([^)]*\)/g, ' ');

  let kind: CaptureTouchKind | null = null;
  for (const [re, k] of KIND_WORDS) {
    if (re.test(plain)) {
      kind = k;
      break;
    }
  }

  let names = findNames(plain);
  if (names.length === 0 && mentions.length === 0) {
    const subject = leadingSubject(plain);
    if (subject) names = [subject];
  }

  return {
    text,
    kind,
    names,
    mentionIds: mentions.map((m) => m.id),
    company: findCompany(plain, kind),
    followUp,
  };
}
