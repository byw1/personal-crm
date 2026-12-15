/**
 * Paste-to-fill: turn an email signature, a LinkedIn page title, or a few
 * lines copied from anywhere into the fields of a new person. Best guesses,
 * shown in the form for you to fix before saving.
 */
import { guessContactKind } from './people.js';

export interface PastedContact {
  firstName: string;
  lastName: string | null;
  company: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  /** A LinkedIn or other profile link, else a website. */
  link: string | null;
  city: string | null;
}

const EMAIL = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const URL_RE =
  /(?:https?:\/\/|www\.)[^\s<>()"']+|(?:linkedin\.com|x\.com|twitter\.com|github\.com|instagram\.com)\/[^\s<>()"']+/i;
const PHONE = /(?:\+?\d[\d\s().-]{6,}\d)/;
const LABEL =
  /^(?:e(?:-?mail)?|m(?:obile)?|t(?:el)?|p(?:hone)?|c(?:ell)?|o(?:ffice)?|w(?:eb)?|d(?:irect)?|ph|mob)\s*[:.]\s*/i;
const SIGNOFF =
  /^(?:best|thanks|thank you|cheers|regards|kind regards|warm regards|best regards|sent from my|--+|—+|sincerely|talk soon|xx?)\b[,!.]?/i;
const TITLE_WORDS =
  /\b(founder|co-?founder|ceo|cto|cfo|coo|cmo|vp|vice president|head|director|manager|engineer|designer|partner|principal|lead|president|chief|associate|analyst|consultant|investor|product|marketing|sales|recruiter|owner|advisor|editor|writer|professor|student|scientist|researcher|developer|architect|officer|specialist|coordinator)\b/i;
const COMPANY_HINT =
  /\b(inc|llc|ltd|gmbh|corp|co|company|labs?|studio|ventures|capital|partners|group|technologies|university|college)\b\.?$/i;
const CITY_STATE =
  /^([A-Z][A-Za-z.'-]+(?:\s[A-Z][A-Za-z.'-]+)*),\s*([A-Z]{2}|[A-Z][a-z]+(?:\s[A-Z][a-z]+)*)$/;

function looksLikeName(line: string): boolean {
  if (/\d|@|\/|:/.test(line)) return false;
  if (TITLE_WORDS.test(line) || COMPANY_HINT.test(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 1 || words.length > 4) return false;
  return words.every(
    (w) => /^[\p{Lu}][\p{L}'’.-]*$/u.test(w) || /^(van|de|der|von|da|di|la|le|du|bin|al)$/i.test(w),
  );
}

function splitFullName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] ?? '',
    lastName: parts.length > 1 ? parts.slice(1).join(' ') : null,
  };
}

/** "Head of Design at Stripe", "Head of Design, Stripe", "Head of Design | Stripe". */
function splitTitleCompany(line: string): { title: string | null; company: string | null } | null {
  const at = line.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (at) return { title: at[1]!.trim(), company: at[2]!.trim() };
  const sep = line
    .split(/\s+[|·•–—-]\s+|,\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sep.length === 2) {
    const [a, b] = sep as [string, string];
    if (TITLE_WORDS.test(a) && !TITLE_WORDS.test(b)) return { title: a, company: b };
    if (TITLE_WORDS.test(b) && !TITLE_WORDS.test(a)) return { title: b, company: a };
  }
  return null;
}

export function parsePastedContact(text: string): PastedContact {
  const out: PastedContact = {
    firstName: '',
    lastName: null,
    company: null,
    title: null,
    email: null,
    phone: null,
    link: null,
    city: null,
  };
  let src = text.replace(/\r/g, '');

  // A LinkedIn page title: "Jane Doe - Head of Design - Stripe | LinkedIn".
  const li = src.trim().match(/^(.+?)\s+[-–|]\s+(.+?)(?:\s+[-–|]\s+(.+?))?\s*\|\s*LinkedIn\s*$/m);
  if (li) {
    Object.assign(out, splitFullName(li[1]!));
    const second = li[2]!.trim();
    const tc = splitTitleCompany(second);
    if (li[3]) {
      out.title = second;
      out.company = li[3].trim();
    } else if (tc) Object.assign(out, tc);
    else if (TITLE_WORDS.test(second)) out.title = second;
    else out.company = second;
    src = src.replace(li[0], '');
  }

  const links: string[] = [];
  const lines: string[] = [];
  for (const rawLine of src.split('\n')) {
    let line = rawLine.trim().replace(LABEL, '');
    if (!line) continue;
    const email = line.match(EMAIL);
    if (email) {
      out.email ??= email[0];
      line = line.replace(email[0], ' ');
    }
    let url: RegExpMatchArray | null;
    while ((url = line.match(URL_RE))) {
      links.push(url[0].replace(/[.,;]+$/, ''));
      line = line.replace(url[0], ' ');
    }
    const phone = line.match(PHONE);
    if (
      phone &&
      phone[0].replace(/\D/g, '').length >= 7 &&
      phone[0].replace(/\D/g, '').length <= 15
    ) {
      out.phone ??= phone[0].trim();
      line = line.replace(phone[0], ' ');
    }
    line = line
      .replace(LABEL, '')
      .replace(/^[\s|·•,–—-]+|[\s|·•,–—-]+$/g, '')
      .trim();
    if (!line || SIGNOFF.test(line)) continue;
    lines.push(line);
  }
  out.link =
    links.find((l) => guessContactKind(l) === 'social') ??
    links.find((l) => !/^mailto:/i.test(l)) ??
    null;

  // Name: the first line that looks like one.
  let i = 0;
  if (!out.firstName) {
    const at = lines.findIndex(looksLikeName);
    if (at >= 0) {
      Object.assign(out, splitFullName(lines[at]!));
      i = at + 1;
    }
  }
  for (const line of lines.slice(i)) {
    if (!out.city) {
      const cs = line.match(CITY_STATE);
      if (cs && !TITLE_WORDS.test(line) && !COMPANY_HINT.test(cs[1]!)) {
        out.city = cs[1]!;
        continue;
      }
    }
    if (!out.title && !out.company) {
      const tc = splitTitleCompany(line);
      if (tc) {
        Object.assign(out, tc);
        continue;
      }
    }
    if (!out.title && TITLE_WORDS.test(line) && line.length <= 80) {
      out.title = line;
      continue;
    }
    if (!out.company && line.length <= 60 && !looksLikeName(line)) {
      out.company = line;
      continue;
    }
  }

  // Only an email: guess the name from it.
  if (!out.firstName && out.email) {
    const local = out.email
      .split('@')[0]!
      .split(/[._-]+/)
      .filter((s) => /^[a-z]{2,}$/i.test(s));
    if (local.length >= 1) {
      const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1).toLowerCase();
      out.firstName = cap(local[0]!);
      out.lastName = local.length > 1 ? local.slice(1).map(cap).join(' ') : null;
    }
  }
  return out;
}
