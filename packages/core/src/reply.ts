/**
 * Reading a reply to the morning digest: "called Sarah, snooze Tom" becomes
 * a list of commands. Pure text in, commands out; the server matches names
 * to people and does them (apps/web/src/server/notify/reply.ts).
 *
 * One command per clause. Clauses are split on new lines, commas, semicolons
 * and "and" before a new verb ("called Sarah and snooze Tom"). A clause with
 * no verb borrows the one before it, so "called Sarah, Tom" logs both.
 */
import { addDays, addMonths, weekday } from './checkin.js';

export type ReplyTouch = 'call' | 'text' | 'meet' | 'video' | 'email' | 'other';

export type ReplyCommand =
  | {
      kind: 'touch';
      touch: ReplyTouch;
      names: string[];
      /** Logged yesterday instead of now. */
      yesterday: boolean;
      text: string;
    }
  | { kind: 'snooze'; names: string[]; until: string; text: string }
  /** "done X": a reminder called X, or else a check-in with a person named X. */
  | { kind: 'done'; target: string; names: string[]; text: string }
  | { kind: 'note'; names: string[]; body: string; text: string }
  | { kind: 'unknown'; text: string };

/** Lines from the quoted original down are dropped, as are signatures. */
export function stripQuoted(body: string): string {
  const out: string[] = [];
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (/^>/.test(line)) continue;
    if (
      /^on\b.*\bwrote:?$/i.test(line) ||
      /^-{2,}\s*(original|forwarded) message/i.test(line) ||
      /^_{5,}$/.test(line) ||
      line === '--' ||
      line === '-- ' ||
      /^sent from my /i.test(line) ||
      /^from:\s/i.test(line)
    ) {
      break;
    }
    out.push(line);
  }
  return out.join('\n').trim();
}

const VERBS: { re: RegExp; cmd: 'touch' | 'snooze' | 'done' | 'note'; touch?: ReplyTouch }[] = [
  { re: /^(?:snoozed?|skip(?:ped)?|postpone(?:d)?|later|push(?:ed)?(?: back)?)\b/i, cmd: 'snooze' },
  { re: /^(?:notes?|remember)\b:?/i, cmd: 'note' },
  { re: /^(?:done(?: with)?|finished|completed?|ticked off|checked off)\b/i, cmd: 'done' },
  {
    re: /^(?:called|rang|phoned|call(?:ed)? with|spoke (?:to|with) .* on the phone)\b/i,
    cmd: 'touch',
    touch: 'call',
  },
  {
    re: /^(?:texted|messaged|text(?:ed)? with|dm(?:'?d|ed)|whatsapp(?:ed)?|imessaged)\b/i,
    cmd: 'touch',
    touch: 'text',
  },
  {
    re: /^(?:facetimed|zoomed|video(?:[- ]called| call(?:ed)?(?: with)?)|video chatted(?: with)?)\b/i,
    cmd: 'touch',
    touch: 'video',
  },
  { re: /^(?:emailed|e-mailed|wrote to|replied to)\b/i, cmd: 'touch', touch: 'email' },
  {
    re: /^(?:met(?: up)?(?: with)?|saw|visited|hung out with|(?:had |grabbed )?(?:a )?(?:coffee|lunch|dinner|drinks?|breakfast|brunch|a walk)(?: with)?)\b/i,
    cmd: 'touch',
    touch: 'meet',
  },
  {
    re: /^(?:caught up(?: with)?|talked (?:to|with)|spoke (?:to|with)|reached(?: out to)?|checked in(?: with)?|pinged)\b/i,
    cmd: 'touch',
    touch: 'other',
  },
];

/** Starts with one of the verbs above (used to split on "and"). */
function startsWithVerb(s: string): boolean {
  return VERBS.some((v) => v.re.test(s.trim()));
}

/** Split a line into clauses. */
function clauses(line: string): string[] {
  const parts = line.split(/[,;]|\.\s+|\.$/).map((s) => s.trim());
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    // "called Sarah and snooze Tom": split before "and/then" + verb only.
    const bits = part.split(/\s+(?:and|then|&)\s+(?=\S)/i);
    let cur = bits[0]!;
    for (const b of bits.slice(1)) {
      if (startsWithVerb(b)) {
        out.push(cur);
        cur = b;
      } else cur = `${cur} and ${b}`;
    }
    out.push(cur);
  }
  return out;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const NUM: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  couple: 2,
  'a couple': 2,
  'a few': 3,
  few: 3,
};

/**
 * Take a "how long" off the end of a snooze clause: "for 2 weeks",
 * "till Friday", "tomorrow", "next month", "until Jan 5". Default a week.
 */
export function snoozeLength(rest: string, today: string): { names: string; until: string } {
  let s = rest.trim();
  let until: string | null = null;
  const take = (re: RegExp, fn: (m: RegExpExecArray) => string | null) => {
    if (until) return;
    const m = re.exec(s);
    if (!m) return;
    const v = fn(m);
    if (v) {
      until = v;
      s = s.slice(0, m.index).trim();
    }
  };
  take(
    /\b(?:for|by)?\s*(\d+|a couple(?: of)?|a few|an?|one|two|three|four|five|six)\s*(day|week|month)s?\s*$/i,
    (m) => {
      const raw = m[1]!.toLowerCase().replace(/ of$/, '');
      const n = /^\d+$/.test(raw) ? Number(raw) : (NUM[raw] ?? 1);
      if (!n || n > 365) return null;
      const unit = m[2]!.toLowerCase();
      return unit === 'day'
        ? addDays(today, n)
        : unit === 'week'
          ? addDays(today, 7 * n)
          : addMonths(today, n);
    },
  );
  take(/\b(?:till|until|to|for)?\s*tomorrow\s*$/i, () => addDays(today, 1));
  take(/\b(?:till|until|to|for)?\s*next week\s*$/i, () => {
    const wd = weekday(today);
    return addDays(today, (8 - wd) % 7 || 7);
  });
  take(/\b(?:till|until|to|for)?\s*next month\s*$/i, () => addMonths(today, 1));
  take(/\b(?:till|until|to|for)?\s*(?:the|this)?\s*weekend\s*$/i, () => {
    const wd = weekday(today);
    return addDays(today, (6 - wd + 7) % 7 || 7);
  });
  take(/\b(?:till|until|to|for)?\s*(?:next\s+)?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*$/i, (m) => {
    const target = DAYS.indexOf(m[1]!.toLowerCase());
    const wd = weekday(today);
    return addDays(today, (target - wd + 7) % 7 || 7);
  });
  take(
    /\b(?:till|until|to)\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*$/i,
    (m) => {
      const month = MONTHS.indexOf(m[1]!.toLowerCase()) + 1;
      const day = Number(m[2]);
      if (day < 1 || day > 31) return null;
      const year = Number(today.slice(0, 4));
      const pad = (n: number) => String(n).padStart(2, '0');
      let d = `${year}-${pad(month)}-${pad(day)}`;
      if (d <= today) d = `${year + 1}-${pad(month)}-${pad(day)}`;
      return d;
    },
  );
  return { names: s, until: until ?? addDays(today, 7) };
}

/** "Sarah and Tom", "Sarah & Tom" → ["Sarah", "Tom"], without filler words. */
export function splitNames(s: string): string[] {
  return s
    .replace(/\b(?:today|this morning|this afternoon|tonight|yesterday|last night)\b/gi, '')
    .replace(/^(?:with|to)\s+/i, '')
    .split(/\s*(?:\band\b|&|\+|\/)\s*/i)
    .map((n) =>
      n
        .replace(/[.!?:]+$/g, '')
        .replace(/^(?:with|to|my|the)\s+/i, '')
        .trim(),
    )
    .filter((n) => n.length > 0 && n.length <= 80);
}

/** Read a reply into commands, in order. Blank lines and greetings are skipped. */
export function parseDigestReply(body: string, today: string): ReplyCommand[] {
  const text = stripQuoted(body);
  const out: ReplyCommand[] = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (
      !l ||
      /^(?:hi|hey|hello|thanks|thank you|cheers|ok|okay|best|regards)\b[!.,\s]*$/i.test(l)
    ) {
      continue;
    }
    // "note Sarah: loves climbing" keeps its commas.
    const note = /^(?:notes?|remember)\s+(?:for\s+|about\s+|on\s+)?([^:]+?)\s*[:\-–]\s*(.+)$/i.exec(
      l,
    );
    if (note) {
      out.push({ kind: 'note', names: splitNames(note[1]!), body: note[2]!.trim(), text: l });
      continue;
    }
    let last: (typeof VERBS)[number] | null = null;
    for (const clause of clauses(l)) {
      const c = clause.trim();
      if (!c) continue;
      let verb = VERBS.find((v) => v.re.test(c)) ?? null;
      let rest = c;
      if (verb) {
        rest = c.replace(verb.re, '').trim();
        last = verb;
      } else if (last) {
        verb = last;
      }
      if (!verb || verb.cmd === 'note') {
        out.push({ kind: 'unknown', text: c });
        continue;
      }
      if (verb.cmd === 'snooze') {
        const { names, until } = snoozeLength(rest, today);
        const list = splitNames(names);
        out.push(
          list.length
            ? { kind: 'snooze', names: list, until, text: c }
            : { kind: 'unknown', text: c },
        );
        continue;
      }
      const yesterday = /\b(?:yesterday|last night)\b/i.test(c);
      const list = splitNames(rest);
      if (!list.length) {
        out.push({ kind: 'unknown', text: c });
        continue;
      }
      out.push(
        verb.cmd === 'done'
          ? { kind: 'done', target: rest.replace(/[.!?]+$/, '').trim(), names: list, text: c }
          : { kind: 'touch', touch: verb.touch!, names: list, yesterday, text: c },
      );
    }
  }
  return out.slice(0, 50);
}
