/**
 * Open loops: promises hiding in notes and touch logs ("I'll send her the
 * deck", "promised to intro him to Dana next week"). Pure text rules, tuned
 * to miss rather than nag: the phrase has to start with a doing word from
 * an allow-list. Claude can find the subtler ones (see the web app's
 * `findLoopsWithClaude`); these rules work with AI off.
 */

import { WHEN, whenToDay } from './capture.js';

export interface FoundLoop {
  /** The task, starting with a verb: "Send Sarah the deck". */
  title: string;
  /** The day it was promised for, if the text says ("by Friday"). */
  dueOn: string | null;
  /** The sentence it came from, for showing where it was found. */
  quote: string;
}

// "I'll", "I will", "I'm going to", "I need to", "I promised to", "remind me to"…
const TRIGGER =
  /\b(?:i(?:'|’)ll|i\s+will|i(?:'|’)m\s+going\s+to|i\s+am\s+going\s+to|i\s+need\s+to|i\s+have\s+to|i\s+should|i\s+must|i\s+promised(?:\s+(?:him|her|them|to))?|i\s+said\s+i(?:'|’)d|i\s+offered\s+to|i\s+owe\s+(?=(?:him|her|them|\p{Lu}))|promised\s+to|(?:need|needs)\s+to|remind\s+me\s+to|todo:|to-do:|to\s+do:|action\s+item:|follow[\s-]?up:)\s*/giu;

const FILLER =
  /^(?:(?:probably|definitely|def|also|really|still|totally|actually|try\s+to|make\s+sure\s+to|then|to|go\s+and)\s+)+/i;

/** Doing words that make a real to-do. Anything else ("I'll see", "I should relax") is skipped. */
const VERBS = new Set(
  (
    'send sent forward share email e-mail text call phone ping message dm intro introduce connect ' +
    'follow check get book schedule set invite write draft review read return pay ask reply respond ' +
    'mail drop bring make put give recommend help grab take sign lend update let circle reach loop ' +
    'find look buy order ship post print fix finish submit start plan host organize organise visit ' +
    'meet back cc add tell remind confirm arrange sort pick hand pass dig'
  ).split(/\s+/),
);

// A whole sentence (or line) at a time.
const SENTENCES = /[^.!?\n]+[.!?]?/g;

const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/**
 * Promises in `text`. `firstName` (the person the note is about) replaces
 * him/her/them in the title, so the reminder reads "Send Sarah the deck".
 */
export function findLoops(text: string, today: string, firstName?: string | null): FoundLoop[] {
  // Mentions read as their names.
  const plain = text.replace(/@\[([^\]\n]+)\]\([^)]+\)/g, '$1').replace(/[*_`#>]/g, '');
  const out: FoundLoop[] = [];
  const seen = new Set<string>();
  for (const m of plain.matchAll(SENTENCES)) {
    const sentence = m[0].trim();
    // "I already sent it", "I should have called" aren't open.
    if (
      sentence.length < 6 ||
      /\b(?:already|should have|would have|could have)\b/i.test(sentence)
    ) {
      continue;
    }
    TRIGGER.lastIndex = 0;
    let t: RegExpExecArray | null;
    while ((t = TRIGGER.exec(sentence))) {
      const owes = /owe\s*$/i.test(t[0]);
      let rest = sentence.slice(t.index + t[0].length).replace(FILLER, '');
      // Stop at the next clause that isn't part of the task.
      rest = rest.split(
        /\s*(?:,\s*(?:but|so|and then|because)\b|\s+but\s+|\s+because\s+|;|\s+-\s+|—)/i,
      )[0]!;
      rest = rest.replace(/[.!?,\s]+$/, '').trim();
      if (!rest) continue;
      const first = rest
        .split(/\s+/)[0]!
        .toLowerCase()
        .replace(/[^a-z-]/g, '');
      if (!owes && !VERBS.has(first)) continue;
      // The "when" part becomes the due day.
      let dueOn: string | null = null;
      const when = new RegExp(`(?:\\s+(?:by|before|on|this))?\\s+${WHEN}\\b`, 'i').exec(` ${rest}`);
      if (when?.groups) {
        dueOn = whenToDay(when.groups, today);
        if (dueOn) rest = ` ${rest}`.slice(0, when.index).trim();
      }
      let title = owes ? `Owe ${rest}` : rest;
      if (firstName) {
        title = title.replace(/\b(?:him|her|them)\b/i, firstName);
      }
      title = capitalize(title.replace(/\s+/g, ' ')).slice(0, 120);
      if (title.split(/\s+/).length < 2) continue;
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title, dueOn, quote: sentence.slice(0, 300) });
    }
  }
  return out.slice(0, 5);
}

/** A stable key for one loop in one note, so a rescan never adds it twice. */
export function loopKey(sourceId: string, title: string): string {
  const norm = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return `${sourceId}:${norm}`;
}
