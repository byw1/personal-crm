/**
 * Texts sent from the CRM: a ready-to-send first draft for each person (no
 * AI needed), and the `sms:` link that opens a phone's Messages app with the
 * text filled in. The words are deliberately plain; you edit before sending.
 */

/** Small, stable variety: the same person gets the same opener on a given day. */
function pick<T>(list: T[], seed: string): T {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return list[h % list.length]!;
}

export interface DraftContext {
  firstName: string;
  /** Seeds the choice of wording (person id + day). */
  seed: string;
  /** Their birthday is today (or within a day). */
  birthday?: boolean;
  /** Months since you were last in touch, if known. */
  monthsSince?: number | null;
}

const OPENERS = [
  (n: string) => `Hey ${n}! It's been a while. How are things?`,
  (n: string) => `Hi ${n}, you came to mind today. How's everything going?`,
  (n: string) => `Hey ${n}, how have you been? Would love to catch up soon.`,
  (n: string) => `${n}! Long time. What's new with you?`,
  (n: string) => `Hey ${n}, just checking in. How's life?`,
];

const LONG = [
  (n: string) => `Hey ${n}, it's been way too long! How are you doing? Coffee soon?`,
  (n: string) => `${n}! I realised it's been ages. How's everything? Let's catch up properly.`,
];

/** A short check-in text in a friendly voice. */
export function draftText(c: DraftContext): string {
  const n = c.firstName.trim() || 'there';
  if (c.birthday) {
    return pick(
      [
        `Happy birthday, ${n}! Hope it's a great one 🎉`,
        `Happy birthday ${n}! Hope you get spoiled today.`,
        `Happy birthday, ${n}! Let's celebrate soon.`,
      ],
      c.seed,
    );
  }
  // Talking points are shown next to the draft rather than pasted into it:
  // they're notes to yourself ("Ask about the new job"), not text to send.
  return pick(c.monthsSince && c.monthsSince >= 6 ? LONG : OPENERS, c.seed)(n);
}

/** The group invite the week plan drafts for a dinner. */
export function dinnerInvite(firstNames: string[], dayLabel: string): string {
  const names =
    firstNames.length <= 1
      ? (firstNames[0] ?? '')
      : `${firstNames.slice(0, -1).join(', ')} and ${firstNames.at(-1)}`;
  return `Hey ${names}! It's been too long. Dinner ${dayLabel}? I'll find a spot.`;
}

/**
 * A phone number or iMessage address to send to, or null. Keeps a leading
 * +, digits and email addresses; drops spaces, dashes and brackets.
 */
export function textHandle(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  if (!v) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v.toLowerCase();
  const digits = v.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return digits.replace(/\D/g, '').length >= 5 ? digits : null;
}

/**
 * Opens Messages with the text filled in. `sms:<to>?&body=` works on both
 * iPhone (which reads `&body`) and Android/Mac (which read `?body`).
 */
export function smsHref(to: string, body: string): string {
  return `sms:${encodeURI(to)}?&body=${encodeURIComponent(body)}`;
}
