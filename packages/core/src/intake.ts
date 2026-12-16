/**
 * Zero-typing intake: reading a scanned code (a badge QR, a vCard QR, a
 * LinkedIn link) into the fields of a new person, and the follow-up plan for
 * someone you just met. Pure functions: the server and the browser share them.
 */
import { addDays } from './checkin.js';
import { parseVCards } from './vcard.js';
import { parsePastedContact, type PastedContact } from './paste.js';
import { guessContactKind } from './people.js';

export const emptyPasted = (): PastedContact => ({
  firstName: '',
  lastName: null,
  company: null,
  title: null,
  email: null,
  phone: null,
  link: null,
  city: null,
});

/** MECARD:N:Doe,Jane;TEL:+1…;EMAIL:jane@x.com;URL:…;ORG:Acme;; (common on badges). */
function parseMeCard(text: string): PastedContact | null {
  const m = text.trim().match(/^MECARD:(.*)$/is);
  if (!m) return null;
  const out = emptyPasted();
  const fields = m[1]!.split(/(?<!\\);/);
  for (const f of fields) {
    const i = f.indexOf(':');
    if (i < 0) continue;
    const key = f.slice(0, i).toUpperCase();
    const value = f
      .slice(i + 1)
      .replace(/\\([;:,\\])/g, '$1')
      .trim();
    if (!value) continue;
    if (key === 'N') {
      const [last, first] = value.split(',').map((s) => s.trim());
      if (first) {
        out.firstName = first;
        out.lastName = last || null;
      } else {
        const parts = value.split(/\s+/);
        out.firstName = parts[0] ?? '';
        out.lastName = parts.slice(1).join(' ') || null;
      }
    } else if (key === 'TEL') out.phone ??= value;
    else if (key === 'EMAIL') out.email ??= value;
    else if (key === 'URL') out.link ??= value;
    else if (key === 'ORG') out.company ??= value;
    else if (key === 'TITLE') out.title ??= value;
  }
  return out.firstName ? out : null;
}

/** A LinkedIn profile URL's slug as a best-guess name: /in/jane-doe-1a2b3c → Jane Doe. */
function nameFromLinkedIn(url: string): { firstName: string; lastName: string | null } | null {
  const slug = url.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1];
  if (!slug) return null;
  const words = decodeURIComponent(slug)
    .split('-')
    .filter((w) => /^[\p{L}']+$/u.test(w) && !/\d/.test(w));
  if (words.length === 0) return null;
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  return {
    firstName: cap(words[0]!),
    lastName: words.length > 1 ? words.slice(1).map(cap).join(' ') : null,
  };
}

/**
 * What a scanned QR code (or pasted text) says about a person. Understands
 * vCards, MECARDs, a bare LinkedIn or other profile link, and otherwise reads
 * it like pasted text (an email signature, a badge's printed lines).
 */
export function parseScannedText(text: string): PastedContact {
  const raw = text.trim();
  if (!raw) return emptyPasted();
  if (/BEGIN:VCARD/i.test(raw)) {
    const c = parseVCards(raw)[0];
    if (c) {
      return {
        firstName: c.firstName,
        lastName: c.lastName,
        company: c.company,
        title: c.title,
        email: c.emails[0]?.value ?? null,
        phone: c.phones[0]?.value ?? null,
        link:
          c.links.find((l) => guessContactKind(l.value) === 'social')?.value ??
          c.links[0]?.value ??
          null,
        city: c.city,
      };
    }
  }
  const me = parseMeCard(raw);
  if (me) return me;
  if (/^(https?:\/\/)?(www\.)?[^\s]+$/i.test(raw) && /\.[a-z]{2,}/i.test(raw)) {
    const out = emptyPasted();
    out.link = raw;
    const n = nameFromLinkedIn(raw);
    if (n) Object.assign(out, n);
    return out;
  }
  return parsePastedContact(raw);
}

/** Fill gaps in `a` from `b`, never overwriting what `a` already has. */
export function mergePasted(a: PastedContact, b: PastedContact): PastedContact {
  const out = { ...a };
  for (const k of Object.keys(b) as (keyof PastedContact)[]) {
    if (!out[k] && b[k]) (out as Record<string, unknown>)[k] = b[k];
  }
  if (!a.firstName && b.firstName) out.lastName = b.lastName ?? a.lastName;
  return out;
}

// ─── Follow-up sequences ──────────────────────────────────────────────────────

export type FollowUpStepId = 'thanks' | 'checkin' | 'coffee';

export interface FollowUpStepDef {
  id: FollowUpStepId;
  /** Days after the day you met. */
  days: number;
  label: string;
  /** The reminder title, with their first name. */
  title: (name: string) => string;
}

/** The three steps for someone new: a thank-you, a check-in, then coffee. */
export const FOLLOW_UP_STEPS: readonly FollowUpStepDef[] = [
  { id: 'thanks', days: 1, label: 'Thank-you', title: (n) => `Send ${n} a thank-you` },
  { id: 'checkin', days: 21, label: 'Check-in', title: (n) => `Check in with ${n}` },
  { id: 'coffee', days: 60, label: 'Coffee', title: (n) => `Ask ${n} to grab coffee` },
];

export const followUpStep = (id: string): FollowUpStepDef | undefined =>
  FOLLOW_UP_STEPS.find((s) => s.id === id);

export interface PlannedFollowUp {
  step: FollowUpStepId;
  dueOn: string;
  title: string;
}

/** The reminders to create for someone met on `metOn` (YYYY-MM-DD). */
export function followUpPlan(metOn: string, firstName: string): PlannedFollowUp[] {
  return FOLLOW_UP_STEPS.map((s) => ({
    step: s.id,
    dueOn: addDays(metOn, s.days),
    title: s.title(firstName),
  }));
}

/**
 * A ready-to-send text for a step, from a template. Short, plain and easy to
 * edit; the AI draft (when on) can replace it.
 */
export function followUpDraft(
  step: FollowUpStepId,
  who: { firstName: string; event?: string | null },
): string {
  const n = who.firstName.trim() || 'there';
  const ev = who.event?.trim();
  switch (step) {
    case 'thanks':
      return ev
        ? `Hi ${n}, great meeting you at ${ev}! Thanks for the chat. Let's stay in touch.`
        : `Hi ${n}, great meeting you! Thanks for the chat. Let's stay in touch.`;
    case 'checkin':
      return ev
        ? `Hi ${n}, hope the last few weeks have been good since ${ev}. How are things going?`
        : `Hi ${n}, hope the last few weeks have been good. How are things going?`;
    case 'coffee':
      return `Hi ${n}, would you be up for a coffee in the next couple of weeks? I'd love to catch up properly.`;
  }
}
