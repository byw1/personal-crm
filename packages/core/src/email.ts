/**
 * Reading emails for the CRM: which address is a company's, the new text of
 * a reply without the quoted history, a short snippet, and the job line in a
 * signature ("Head of Design | Figma") for the job-change radar. Pure
 * functions, no I/O; the mailbox code is in apps/web/src/server/email.
 */

/** Mail providers whose domain says nothing about where someone works. */
export const FREE_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'yahoo.com',
  'yahoo.co.uk',
  'ymail.com',
  'hotmail.com',
  'hotmail.co.uk',
  'outlook.com',
  'live.com',
  'msn.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'fastmail.com',
  'fastmail.fm',
  'hey.com',
  'gmx.com',
  'gmx.de',
  'gmx.net',
  'web.de',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'yandex.ru',
  'qq.com',
  '163.com',
  'naver.com',
  'comcast.net',
  'verizon.net',
  'att.net',
  'sbcglobal.net',
  'btinternet.com',
  'orange.fr',
  'free.fr',
  'tutanota.com',
  'duck.com',
  'privaterelay.appleid.com',
]);

/** Second-level labels that come before a country code: `co.uk`, `com.au`. */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ltd', 'plc']);

/** `Sarah@Mail.Figma.com` → `mail.figma.com`. Null when it isn't an address. */
export function emailDomain(email: string): string | null {
  const m = /@([^@\s>]+)$/.exec(email.trim());
  return m ? m[1]!.toLowerCase().replace(/\.$/, '') : null;
}

/** The registrable part: `mail.figma.com` → `figma.com`, `x.co.uk` → `x.co.uk`. */
export function baseDomain(domain: string): string {
  const parts = domain.toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const sld = parts[parts.length - 2]!;
  const tld = parts[parts.length - 1]!;
  const keep = tld.length === 2 && SECOND_LEVEL.has(sld) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

/** A domain that belongs to an employer rather than a mail provider. */
export function isWorkDomain(domain: string | null | undefined): domain is string {
  if (!domain) return false;
  const base = baseDomain(domain);
  if (FREE_MAIL_DOMAINS.has(domain) || FREE_MAIL_DOMAINS.has(base)) return false;
  // Universities and governments aren't usually "a new job".
  if (/\.(edu|gov|mil)$/.test(base) || /\.(ac|edu|gov)\.[a-z]{2}$/.test(base)) return false;
  return true;
}

/** `blue-bottle.co.uk` → `Blue Bottle`. A guess, for when there's no signature. */
export function companyFromDomain(domain: string): string {
  const label = baseDomain(domain).split('.')[0] ?? domain;
  return label
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');
}

const COMPANY_SUFFIX =
  /\b(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|sa|ag|bv|nv|pty|pte|srl|oy|ab|as|holdings|group|hq)\b\.?/g;

/** `The Figma, Inc.` → `figma`, for comparing company names. */
export function normalizeCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[.,'’"()]/g, ' ')
    .replace(COMPANY_SUFFIX, ' ')
    .replace(/^\s*the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Same employer? Ignores case, punctuation, "Inc." and spaces; a domain counts as its name. */
export function sameCompany(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const squash = (s: string) => {
    const t = s.includes('@') ? (emailDomain(s) ?? s) : s;
    const v = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(t.trim()) ? companyFromDomain(t.trim()) : t;
    return normalizeCompany(v).replace(/\s+/g, '');
  };
  const x = squash(a);
  const y = squash(b);
  return !!x && x === y;
}

// ─── The text of an email ─────────────────────────────────────────────────────

const QUOTE_START = [
  /^On .{4,200}(wrote|writes):\s*$/i,
  /^Le .{4,200}a écrit\s*:\s*$/i,
  /^Am .{4,200}schrieb .*:\s*$/i,
  /^El .{4,200}escribió:\s*$/i,
  /^-{2,}\s*Original Message\s*-{2,}/i,
  /^-{2,}\s*Forwarded message\s*-{2,}/i,
  /^Begin forwarded message:/i,
  /^_{10,}\s*$/,
  /^From:\s.+/i,
  /^Sent from my (iPhone|iPad|Android|phone)/i,
  /^Get Outlook for /i,
];

/**
 * What the sender wrote this time: everything above the quoted history
 * ("On Tue, Sarah wrote:", "> …", "-----Original Message-----").
 */
export function newText(text: string | null | undefined): string {
  if (!text) return '';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (t.startsWith('>')) break;
    // "On Tue, Dec 3, 2026 at 9:14 AM Sarah Chen <sarah@…>\nwrote:" wraps over two lines.
    const joined = `${t} ${(lines[i + 1] ?? '').trim()}`;
    if (QUOTE_START.some((re) => re.test(t)) || /^On .{4,200}wrote:\s*$/i.test(joined)) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

/** About 200 characters of the new text, on one line, without the signature. */
export function snippetOf(text: string | null | undefined, max = 200): string | null {
  let body = newText(text);
  const sig = body.search(/\n--\s*\n/);
  if (sig > 0) body = body.slice(0, sig);
  const one = body.replace(/\s+/g, ' ').trim();
  if (!one) return null;
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

// ─── Signatures ───────────────────────────────────────────────────────────────

const TITLE_WORDS =
  /\b(founder|co-?founder|ceo|cto|cfo|coo|cmo|cpo|ciso|vp|svp|evp|avp|vice president|president|director|head|manager|lead|engineer|engineering|designer|design|partner|principal|associate|analyst|consultant|officer|chief|product|marketing|sales|recruiter|recruiting|talent|counsel|attorney|lawyer|scientist|researcher|editor|producer|owner|investor|advisor|adviser|developer|architect|specialist|coordinator|executive|chair|chairman|chairwoman|professor|intern|operations|strategy|staff|senior|sr|junior|jr|account|growth|community|success|support|writer|journalist|reporter|teacher|doctor|physician|nurse|md|phd|gm|general manager|board member|managing|fellow|entrepreneur|creator|artist|photographer|programmer)\b/i;

const NOT_A_JOB_LINE =
  /(@|https?:|www\.|\.com\b|\.io\b|\+?\d[\d\s().-]{6,}|\b(mobile|cell|tel|phone|fax|office|direct|m|t|p|e|w)\s*[:.]|confidential|unsubscribe|this (e-?mail|message)|sent from|calendly|linkedin|twitter|pronouns?|\b(she|he|they)\/(her|him|them)\b|\bsuite\b|\bstreet\b|\bst\.|\bave\b|\bavenue\b|\broad\b|\bfloor\b|^\d)/i;

const SEPARATORS = /\s*(?:\||·|•|•|–|—| - |, | @ | at )\s*/i;

export interface SignatureJob {
  company: string;
  title: string | null;
  /** The lines the job came from, to show as evidence. */
  lines: string[];
}

function looksLikeTitle(s: string): boolean {
  return TITLE_WORDS.test(s);
}

function plausibleCompany(s: string): boolean {
  const t = s.trim();
  if (t.length < 2 || t.length > 40) return false;
  if (t.split(/\s+/).length > 5) return false;
  if (NOT_A_JOB_LINE.test(t)) return false;
  if (!/[a-z]/i.test(t)) return false;
  if (looksLikeTitle(t) && t.split(/\s+/).length > 1) return false;
  if (/^(thanks|thank you|best|cheers|regards|warmly|sincerely|talk soon|xo|love)\b/i.test(t))
    return false;
  return true;
}

function cleanPart(s: string): string {
  return s
    .replace(/^[\s*_|·•,-]+|[\s*_|·•,-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "Head of Design at Figma", "Head of Design | Figma" → title and company. */
function splitJobLine(line: string): { title: string | null; company: string } | null {
  const at = /^(.{2,80}?)\s+(?:at|@)\s+(.{2,60})$/i.exec(line);
  if (at && looksLikeTitle(at[1]!) && plausibleCompany(at[2]!))
    return { title: cleanPart(at[1]!), company: cleanPart(at[2]!) };
  const parts = line.split(SEPARATORS).map(cleanPart).filter(Boolean);
  if (parts.length >= 2) {
    const ti = parts.findIndex(looksLikeTitle);
    if (ti >= 0) {
      const company = parts.find((p, i) => i !== ti && plausibleCompany(p) && !looksLikeTitle(p));
      if (company) return { title: parts[ti]!, company };
    }
  }
  return null;
}

/**
 * The job in an email signature, found under the sender's name in the last
 * lines of what they wrote this time. Null unless it's fairly clear: a line
 * with a title and a company ("VP Sales | Figma", "Head of Design at Figma"),
 * or a title line followed by a company line.
 */
export function parseSignature(
  text: string | null | undefined,
  who: { firstName: string; lastName?: string | null; nickname?: string | null },
): SignatureJob | null {
  const body = newText(text);
  if (!body) return null;
  const lines = body
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && !/^--\s*$/.test(l));
  const tail = lines.slice(-14);
  const lower = (s: string) => s.toLowerCase();
  const first = lower(who.firstName.trim());
  const full = who.lastName ? lower(`${who.firstName.trim()} ${who.lastName.trim()}`) : null;
  const nick = who.nickname ? lower(who.nickname.trim()) : null;
  const names = [full, nick && who.lastName ? lower(`${nick} ${who.lastName.trim()}`) : null]
    .concat([first, nick])
    .filter((n): n is string => !!n);

  // The last line that starts with their name (full name preferred).
  let at = -1;
  let rest = '';
  for (const n of names) {
    for (let i = tail.length - 1; i >= 0; i--) {
      const l = lower(tail[i]!);
      if (l === n || l.startsWith(`${n} `) || l.startsWith(`${n},`) || l.startsWith(`${n}|`)) {
        // A bare first name only counts as the signature when it's alone on its line.
        if (n === first && n !== full && l !== n) continue;
        at = i;
        rest = cleanPart(tail[i]!.slice(n.length));
        break;
      }
    }
    if (at >= 0) break;
  }
  if (at < 0) return null;

  const after = tail
    .slice(at + 1, at + 5)
    .filter(
      (l) => !/^\(?(she|he|they)\/(her|him|them)\)?$/i.test(l) && !/^(mba|phd|cpa)$/i.test(l),
    );
  const candidates = [rest, ...after].filter(Boolean);
  for (let i = 0; i < candidates.length; i++) {
    const line = candidates[i]!;
    if (NOT_A_JOB_LINE.test(line) && !SEPARATORS.test(line)) continue;
    const both = splitJobLine(line);
    if (both) return { ...both, lines: [line] };
    if (looksLikeTitle(line) && !NOT_A_JOB_LINE.test(line)) {
      const next = candidates[i + 1];
      if (next && plausibleCompany(next) && !looksLikeTitle(next))
        return { title: cleanPart(line), company: cleanPart(next), lines: [line, next] };
      continue;
    }
    // A company line before the title ("Figma\nHead of Design") is rarer; allow it.
    const next = candidates[i + 1];
    if (
      i > 0 &&
      plausibleCompany(line) &&
      next &&
      looksLikeTitle(next) &&
      !NOT_A_JOB_LINE.test(next)
    )
      return { title: cleanPart(next), company: cleanPart(line), lines: [line, next] };
  }
  return null;
}

/** Open an email in Gmail (by Message-ID) or in Mail on a Mac. */
export function emailWebUrl(provider: string | null | undefined, messageId: string): string {
  const id = messageId.replace(/^<|>$/g, '');
  if (provider === 'gmail')
    return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`rfc822msgid:${id}`)}`;
  return `message://${encodeURIComponent(`<${id}>`)}`;
}
