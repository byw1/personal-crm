/**
 * vCard (3.0 and 4.0, plus the 2.1 bits Apple and Android still write):
 * reading an export from Apple Contacts or a phone, and writing one back out.
 */
import type { ImportedContact, ContactDetail } from './contacts.js';
import { emptyContact, parseBirthday } from './contacts.js';
import { guessContactKind } from './people.js';

interface VLine {
  group: string | null;
  name: string;
  params: Record<string, string[]>;
  value: string;
}

/** Undo line folding and quoted-printable soft breaks. */
function unfold(text: string): string[] {
  const raw = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const out: string[] = [];
  for (const line of raw) {
    const prev = out.length ? out[out.length - 1]! : null;
    if (prev !== null && (line.startsWith(' ') || line.startsWith('\t'))) {
      out[out.length - 1] = prev + line.slice(1);
    } else if (
      prev !== null &&
      /QUOTED-PRINTABLE/i.test(prev.split(':')[0] ?? '') &&
      prev.endsWith('=')
    ) {
      out[out.length - 1] = prev.slice(0, -1) + line;
    } else {
      out.push(line);
    }
  }
  return out;
}

function decodeQuotedPrintable(v: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '=' && /^[0-9A-F]{2}$/i.test(v.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(v.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(v.charCodeAt(i));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function parseLine(line: string): VLine | null {
  // The name and params end at the first colon outside quotes.
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inQuote = !inQuote;
    else if (line[i] === ':' && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon).split(';');
  let value = line.slice(colon + 1);
  const fullName = head[0]!;
  const dot = fullName.indexOf('.');
  const group = dot >= 0 ? fullName.slice(0, dot).toLowerCase() : null;
  const name = (dot >= 0 ? fullName.slice(dot + 1) : fullName).toUpperCase();
  const params: Record<string, string[]> = {};
  for (const p of head.slice(1)) {
    const eq = p.indexOf('=');
    const key = (eq >= 0 ? p.slice(0, eq) : 'TYPE').toUpperCase();
    const vals = (eq >= 0 ? p.slice(eq + 1) : p)
      .replace(/^"|"$/g, '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    (params[key] ??= []).push(...vals);
  }
  if (params.ENCODING?.includes('quoted-printable')) value = decodeQuotedPrintable(value);
  return { group, name, params, value };
}

/** Split on separators that aren't escaped, then unescape each part. */
function splitValue(value: string, sep: ';' | ','): string[] {
  const parts: string[] = [];
  let cur = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === '\\' && i + 1 < value.length) {
      cur += c + value[i + 1];
      i++;
    } else if (c === sep) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  return parts.map(unescapeText);
}

function unescapeText(v: string): string {
  return v.replace(/\\([nN,;\\:])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

const IGNORED_TYPES = new Set(['internet', 'pref', 'voice', 'x400', 'msg', 'text', 'uri']);
const LABELS: Record<string, string> = {
  cell: 'mobile',
  iphone: 'iPhone',
  home: 'home',
  work: 'work',
  main: 'main',
  other: 'other',
  fax: 'fax',
  mobile: 'mobile',
};

/** Apple writes custom labels as `item1.X-ABLabel:_$!<Mobile>!$_` or plain text. */
function cleanLabel(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.replace(/^_\$!<(.*)>!\$_$/, '$1').trim();
  return v || null;
}

function labelFor(line: VLine, groupLabels: Map<string, string>): string | null {
  if (line.group && groupLabels.has(line.group)) return groupLabels.get(line.group)!;
  for (const t of line.params.TYPE ?? []) {
    if (IGNORED_TYPES.has(t)) continue;
    return LABELS[t] ?? t;
  }
  return null;
}

/** Parse every card in a .vcf file. Cards with no name and no company are dropped. */
export function parseVCards(text: string): ImportedContact[] {
  const lines = unfold(text);
  const out: ImportedContact[] = [];
  let card: VLine[] | null = null;
  for (const raw of lines) {
    const line = parseLine(raw);
    if (!line) continue;
    if (line.name === 'BEGIN' && line.value.toUpperCase() === 'VCARD') card = [];
    else if (line.name === 'END' && line.value.toUpperCase() === 'VCARD') {
      if (card) {
        const c = cardToContact(card);
        if (c) out.push(c);
      }
      card = null;
    } else card?.push(line);
  }
  return out;
}

function cardToContact(lines: VLine[]): ImportedContact | null {
  const c = emptyContact();
  const groupLabels = new Map<string, string>();
  for (const l of lines) {
    if (l.name === 'X-ABLABEL' && l.group) {
      const label = cleanLabel(unescapeText(l.value));
      if (label) groupLabels.set(l.group, label);
    }
  }
  let fn = '';
  let isCompanyCard = false;
  const push = (list: ContactDetail[], value: string, label: string | null) => {
    const v = value.trim();
    if (v && !list.some((d) => d.value === v)) list.push({ value: v, label });
  };
  for (const l of lines) {
    switch (l.name) {
      case 'N': {
        const [last = '', first = '', middle = ''] = splitValue(l.value, ';');
        c.firstName = [first, middle]
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' ');
        c.lastName = last.trim() || null;
        break;
      }
      case 'FN':
        fn = unescapeText(l.value).trim();
        break;
      case 'NICKNAME':
        c.nickname = splitValue(l.value, ',')[0]?.trim() || null;
        break;
      case 'ORG':
        c.company = splitValue(l.value, ';')[0]?.trim() || null;
        break;
      case 'TITLE':
        c.title = unescapeText(l.value).trim() || null;
        break;
      case 'EMAIL':
        push(c.emails, unescapeText(l.value), labelFor(l, groupLabels));
        break;
      case 'TEL':
        push(c.phones, unescapeText(l.value).replace(/^tel:/i, ''), labelFor(l, groupLabels));
        break;
      case 'URL':
        push(c.links, unescapeText(l.value), labelFor(l, groupLabels));
        break;
      case 'X-SOCIALPROFILE': {
        const v = unescapeText(l.value).trim();
        const kind = l.params.TYPE?.[0] ?? null;
        // Apple sometimes writes `x-apple:handle`; keep real links and handles.
        const value = v.replace(/^x-apple:/i, '');
        push(c.links, value, kind ? kind[0]!.toUpperCase() + kind.slice(1) : null);
        break;
      }
      case 'ADR': {
        const [, ext = '', street = '', city = '', region = '', postal = '', country = ''] =
          splitValue(l.value, ';').map((s) => s.trim());
        const text = [
          [street, ext].filter(Boolean).join(', '),
          [city, [region, postal].filter(Boolean).join(' ')].filter(Boolean).join(', '),
          country,
        ]
          .filter(Boolean)
          .join(', ')
          .replace(/\n+/g, ', ');
        if (text) {
          push(c.addresses, text, labelFor(l, groupLabels));
          if (!c.city && city) {
            c.city = city;
            c.region = region || null;
            c.country = country || null;
          }
        }
        break;
      }
      case 'BDAY':
        c.birthday = parseBirthday(l.value) ?? c.birthday;
        break;
      case 'NOTE': {
        const n = unescapeText(l.value).trim();
        if (n) c.note = c.note ? `${c.note}\n\n${n}` : n;
        break;
      }
      case 'X-ABSHOWAS':
        isCompanyCard = l.value.trim().toUpperCase() === 'COMPANY';
        break;
    }
  }
  if (!c.firstName && !c.lastName && fn) {
    const parts = fn.split(/\s+/);
    c.firstName = parts[0]!;
    c.lastName = parts.slice(1).join(' ') || null;
  }
  if (!c.firstName && c.lastName) {
    c.firstName = c.lastName;
    c.lastName = null;
  }
  if (!c.firstName) {
    // A card for a business, not a person: keep it only if it has a name to show.
    if (!c.company) return null;
    isCompanyCard = true;
  }
  if (isCompanyCard && !c.firstName) c.firstName = c.company ?? '';
  // Apple puts LinkedIn and Twitter in URL too; tidy kinds happen at import time.
  c.links = c.links.map((d) => ({ ...d, label: d.label ?? linkLabel(d.value) }));
  return c;
}

function linkLabel(v: string): string | null {
  if (guessContactKind(v) !== 'social') return null;
  const m = v.match(/(linkedin|twitter|x|instagram|github|threads|bsky)\./i);
  if (!m) return null;
  const s = m[1]!.toLowerCase();
  return s === 'linkedin'
    ? 'LinkedIn'
    : s === 'github'
      ? 'GitHub'
      : s[0]!.toUpperCase() + s.slice(1);
}

// ─── Writing ──────────────────────────────────────────────────────────────────

export interface VCardPerson {
  firstName: string;
  lastName?: string | null;
  nickname?: string | null;
  company?: string | null;
  title?: string | null;
  summary?: string | null;
  emails?: ContactDetail[];
  phones?: ContactDetail[];
  links?: ContactDetail[];
  addresses?: ContactDetail[];
  birthday?: { month: number; day: number; year?: number | null } | null;
  tags?: string[];
  uid?: string;
}

const esc = (v: string) =>
  v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');

/** Fold at 75 octets, never splitting a UTF-8 character. */
function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (curBytes + b > limit) {
      out.push(cur);
      cur = '';
      curBytes = 0;
    }
    cur += ch;
    curBytes += b;
  }
  out.push(cur);
  return out.map((l, i) => (i === 0 ? l : ` ${l}`)).join('\r\n');
}

const typeParam = (label: string | null | undefined) => {
  const l = (label ?? '').trim().toLowerCase();
  if (!l) return '';
  if (l === 'mobile' || l === 'cell' || l === 'iphone') return ';TYPE=CELL';
  if (/^[a-z]+$/.test(l)) return `;TYPE=${l.toUpperCase()}`;
  return '';
};

/** A vCard 3.0 card: opens in Apple Contacts, Google Contacts and phones. */
export function toVCard(p: VCardPerson): string {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
  lines.push(`N:${esc(p.lastName ?? '')};${esc(p.firstName)};;;`);
  lines.push(`FN:${esc([p.firstName, p.lastName].filter(Boolean).join(' '))}`);
  if (p.nickname) lines.push(`NICKNAME:${esc(p.nickname)}`);
  if (p.company) lines.push(`ORG:${esc(p.company)}`);
  if (p.title) lines.push(`TITLE:${esc(p.title)}`);
  for (const e of p.emails ?? [])
    lines.push(`EMAIL;TYPE=INTERNET${typeParam(e.label)}:${esc(e.value)}`);
  for (const t of p.phones ?? []) lines.push(`TEL${typeParam(t.label)}:${esc(t.value)}`);
  for (const a of p.addresses ?? []) lines.push(`ADR${typeParam(a.label)}:;;${esc(a.value)};;;;`);
  for (const u of p.links ?? []) lines.push(`URL:${esc(u.value)}`);
  if (p.birthday) {
    const mm = String(p.birthday.month).padStart(2, '0');
    const dd = String(p.birthday.day).padStart(2, '0');
    lines.push(p.birthday.year ? `BDAY:${p.birthday.year}-${mm}-${dd}` : `BDAY:--${mm}-${dd}`);
  }
  if (p.summary) lines.push(`NOTE:${esc(p.summary)}`);
  if (p.tags?.length) lines.push(`CATEGORIES:${p.tags.map(esc).join(',')}`);
  if (p.uid) lines.push(`UID:${esc(p.uid)}`);
  lines.push('END:VCARD');
  return lines.map(fold).join('\r\n') + '\r\n';
}
