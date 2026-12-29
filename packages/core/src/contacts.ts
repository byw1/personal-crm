/**
 * Contacts from other apps, in one shape: Apple Contacts (vCard), Google
 * Contacts (CSV), LinkedIn connections (CSV), and any CSV with name and
 * email columns. Pure functions, so the import preview, the tests and the
 * server all read files the same way.
 */
import { parseCsv } from './csv.js';
import { parseVCards } from './vcard.js';
import { normalizeContact } from './people.js';
import type { FieldShape } from './fields.js';
import { currentRegion, phoneKey } from './region.js';

export interface ContactDetail {
  value: string;
  label: string | null;
}

/** A value for a custom field, from a matched-up column. A field with a new name is made. */
export interface ImportedField extends FieldShape {
  name: string;
  value: string;
}

export interface ImportedContact {
  firstName: string;
  lastName: string | null;
  nickname: string | null;
  company: string | null;
  title: string | null;
  emails: ContactDetail[];
  phones: ContactDetail[];
  /** Websites and social profiles (LinkedIn, Instagram…). */
  links: ContactDetail[];
  addresses: ContactDetail[];
  city: string | null;
  region: string | null;
  country: string | null;
  birthday: { month: number; day: number; year: number | null } | null;
  note: string | null;
  howWeMet: string | null;
  /** `YYYY-MM-DD`: for LinkedIn, the day you connected. */
  metOn: string | null;
  /** Labels or groups from the source app, kept as tags. */
  groups: string[];
  /** A circle by name, from a matched-up column. No such circle: kept as a tag. */
  circle?: string | null;
  /** `YYYY-MM-DD` you were last in touch, from a matched-up column. */
  lastContact?: string | null;
  custom?: ImportedField[];
}

export type ImportFormat = 'vcard' | 'google' | 'linkedin' | 'csv';

export const IMPORT_FORMAT_LABELS: Record<ImportFormat, string> = {
  vcard: 'Apple Contacts (vCard)',
  google: 'Google Contacts (CSV)',
  linkedin: 'LinkedIn connections (CSV)',
  csv: 'Spreadsheet',
};

export const emptyContact = (): ImportedContact => ({
  firstName: '',
  lastName: null,
  nickname: null,
  company: null,
  title: null,
  emails: [],
  phones: [],
  links: [],
  addresses: [],
  city: null,
  region: null,
  country: null,
  birthday: null,
  note: null,
  howWeMet: null,
  metOn: null,
  groups: [],
});

/**
 * Birthdays as apps write them: `1990-04-12`, `19900412`, `--04-12`,
 * `--0412`, Apple's `1604-04-12` for "no year", `04/12/1990`. Which half of
 * the last one is the month follows your region, unless only one fits;
 * `12.04.1990` is always day first.
 */
export function parseBirthday(raw: string): ImportedContact['birthday'] {
  const v = raw.trim().replace(/T.*$/, '');
  let y: number | null = null;
  let m: number;
  let d: number;
  let match: RegExpMatchArray | null;
  if ((match = v.match(/^(\d{4})-?(\d{2})-?(\d{2})$/))) {
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  } else if ((match = v.match(/^--(\d{2})-?(\d{2})$/))) {
    m = Number(match[1]);
    d = Number(match[2]);
  } else if ((match = v.match(/^(\d{1,2})([/.-])(\d{1,2})(?:\2(\d{4}))?\.?$/))) {
    const [a, b] = [Number(match[1]), Number(match[3])];
    // Dots are only used day first ("15.04.1990").
    const usual = match[2] === '.' || currentRegion().dateOrder === 'dmy';
    const dayFirst = a > 12 || (usual && b <= 12);
    [m, d] = dayFirst ? [b, a] : [a, b];
    y = match[4] ? Number(match[4]) : null;
  } else return null;
  if (y !== null && (y <= 1604 || y < 1800)) y = null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { month: m, day: d, year: y };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** LinkedIn's "15 Mar 2021" (or "03/15/2021" in older exports) as `2021-03-15`. */
export function parseLinkedInDate(raw: string): string | null {
  const v = raw.trim();
  let m = v.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (m) {
    const mi = MONTHS.indexOf(m[2]!.toLowerCase());
    if (mi < 0) return null;
    return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  }
  m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? v : null;
}

// ─── CSV sources ──────────────────────────────────────────────────────────────

type Row = (names: string[]) => string;

function headerIndex(header: string[]): (row: string[]) => Row {
  const idx = new Map<string, number>();
  header.forEach((h, i) => {
    const k = h.trim().toLowerCase();
    if (!idx.has(k)) idx.set(k, i);
  });
  return (row: string[]) => (names: string[]) => {
    for (const n of names) {
      const i = idx.get(n.toLowerCase());
      if (i !== undefined && row[i]?.trim()) return row[i]!.trim();
    }
    return '';
  };
}

/** Google packs several values into one cell with " ::: ". */
const multi = (v: string) =>
  v
    .split(':::')
    .map((s) => s.trim())
    .filter(Boolean);

const cleanGoogleLabel = (v: string) => {
  const l = v.replace(/^\*\s*/, '').trim();
  return l && l.toLowerCase() !== 'other' ? l.toLowerCase() : l ? 'other' : null;
};

function fromGoogle(header: string[], rows: string[][]): ImportedContact[] {
  const at = headerIndex(header);
  const lower = header.map((h) => h.trim().toLowerCase());
  const numbered = (prefix: string) => {
    const nums = new Set<number>();
    const re = new RegExp(`^${prefix} (\\d+) - `, 'i');
    for (const h of lower) {
      const m = h.match(re);
      if (m) nums.add(Number(m[1]));
    }
    return [...nums].sort((a, b) => a - b);
  };
  return rows.map((row) => {
    const get = at(row);
    const c = emptyContact();
    c.firstName = [get(['First Name', 'Given Name']), get(['Middle Name', 'Additional Name'])]
      .filter(Boolean)
      .join(' ');
    c.lastName = get(['Last Name', 'Family Name']) || null;
    if (!c.firstName && !c.lastName) {
      const full = get(['Name', 'File As']);
      const [first, ...rest] = full.split(/\s+/);
      c.firstName = first ?? '';
      c.lastName = rest.join(' ') || null;
    }
    c.nickname = get(['Nickname']) || null;
    c.company = get(['Organization Name', 'Organization 1 - Name', 'Company']) || null;
    c.title = get(['Organization Title', 'Organization 1 - Title', 'Job Title']) || null;
    c.note = get(['Notes']) || null;
    const bday = get(['Birthday']);
    c.birthday = bday ? parseBirthday(bday) : null;
    const labels = multi(get(['Labels', 'Group Membership']))
      .map((l) => l.replace(/^\*\s*/, ''))
      .filter((l) => !/^mycontacts$|^starred$|^other contacts$|^imported on /i.test(l));
    c.groups = labels;

    for (const n of numbered('e-mail')) {
      const label = cleanGoogleLabel(get([`E-mail ${n} - Label`, `E-mail ${n} - Type`]));
      for (const v of multi(get([`E-mail ${n} - Value`]))) c.emails.push({ value: v, label });
    }
    for (const n of numbered('phone')) {
      const label = cleanGoogleLabel(get([`Phone ${n} - Label`, `Phone ${n} - Type`]));
      for (const v of multi(get([`Phone ${n} - Value`]))) c.phones.push({ value: v, label });
    }
    for (const n of numbered('website')) {
      const label = cleanGoogleLabel(get([`Website ${n} - Label`, `Website ${n} - Type`]));
      for (const v of multi(get([`Website ${n} - Value`]))) c.links.push({ value: v, label });
    }
    for (const n of numbered('address')) {
      const label = cleanGoogleLabel(get([`Address ${n} - Label`, `Address ${n} - Type`]));
      const formatted = get([`Address ${n} - Formatted`]).replace(/\s*\n\s*/g, ', ');
      const city = get([`Address ${n} - City`]);
      const region = get([`Address ${n} - Region`]);
      const country = get([`Address ${n} - Country`]);
      const text =
        formatted ||
        [
          get([`Address ${n} - Street`]),
          city,
          [region, get([`Address ${n} - Postal Code`])].filter(Boolean).join(' '),
          country,
        ]
          .filter(Boolean)
          .join(', ');
      if (text) c.addresses.push({ value: text, label });
      if (!c.city && city) {
        c.city = city;
        c.region = region || null;
        c.country = country || null;
      }
    }
    return c;
  });
}

function fromLinkedIn(header: string[], rows: string[][]): ImportedContact[] {
  const at = headerIndex(header);
  return rows.map((row) => {
    const get = at(row);
    const c = emptyContact();
    c.firstName = get(['First Name']);
    c.lastName = get(['Last Name']) || null;
    c.company = get(['Company']) || null;
    c.title = get(['Position']) || null;
    const email = get(['Email Address']);
    if (email) c.emails.push({ value: email, label: null });
    const url = get(['URL', 'Profile URL']);
    if (url) c.links.push({ value: url, label: 'LinkedIn' });
    const connected = get(['Connected On']);
    c.metOn = connected ? parseLinkedInDate(connected) : null;
    c.howWeMet = 'Connected on LinkedIn';
    return c;
  });
}

/** Any spreadsheet: looks for the usual column names (Outlook, Numbers, hand-made). */
function fromGenericCsv(header: string[], rows: string[][]): ImportedContact[] {
  const at = headerIndex(header);
  return rows.map((row) => {
    const get = at(row);
    const c = emptyContact();
    c.firstName = get(['First Name', 'First', 'Given Name', 'Firstname']);
    c.lastName = get(['Last Name', 'Last', 'Surname', 'Family Name', 'Lastname']) || null;
    if (!c.firstName && !c.lastName) {
      const [first, ...rest] = get(['Name', 'Full Name', 'Display Name', 'Contact']).split(/\s+/);
      c.firstName = first ?? '';
      c.lastName = rest.join(' ') || null;
    }
    c.nickname = get(['Nickname']) || null;
    c.company = get(['Company', 'Organization', 'Organisation', 'Employer']) || null;
    c.title = get(['Job Title', 'Title', 'Position', 'Role']) || null;
    for (const [col, label] of [
      ['Email', null],
      ['E-mail', null],
      ['Email Address', null],
      ['E-mail Address', null],
      ['Work Email', 'work'],
      ['Home Email', 'home'],
      ['E-mail 2 Address', null],
      ['E-mail 3 Address', null],
    ] as const) {
      const v = get([col]);
      if (v && !c.emails.some((e) => e.value === v)) c.emails.push({ value: v, label });
    }
    for (const [col, label] of [
      ['Phone', null],
      ['Mobile', 'mobile'],
      ['Mobile Phone', 'mobile'],
      ['Cell', 'mobile'],
      ['Phone Number', null],
      ['Home Phone', 'home'],
      ['Business Phone', 'work'],
      ['Work Phone', 'work'],
    ] as const) {
      const v = get([col]);
      if (v && !c.phones.some((e) => e.value === v)) c.phones.push({ value: v, label });
    }
    for (const col of ['Website', 'Web Page', 'URL', 'LinkedIn', 'Linkedin URL']) {
      const v = get([col]);
      if (v && !c.links.some((e) => e.value === v))
        c.links.push({ value: v, label: /linkedin/i.test(col) ? 'LinkedIn' : null });
    }
    c.city = get(['City', 'Home City', 'Business City']) || null;
    c.region = get(['State', 'Region', 'Home State', 'Business State']) || null;
    c.country = get(['Country', 'Home Country/Region', 'Business Country/Region']) || null;
    const bday = get(['Birthday']);
    c.birthday = bday ? parseBirthday(bday) : null;
    c.note = get(['Notes', 'Note']) || null;
    return c;
  });
}

// ─── Detect and parse ─────────────────────────────────────────────────────────

/** Find the header row (LinkedIn puts a few lines of notes above it). */
export function findHeader(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = rows[i]!.map((c) => c.trim().toLowerCase());
    const hasName = cells.some((c) =>
      ['first name', 'given name', 'name', 'full name', 'last name', 'first'].includes(c),
    );
    if (hasName && cells.length >= 2) return i;
  }
  return 0;
}

export function detectImportFormat(text: string): ImportFormat {
  const head = text.replace(/^﻿/, '').trimStart().slice(0, 4000);
  if (/^BEGIN:VCARD/i.test(head)) return 'vcard';
  const rows = parseCsv(head);
  const header = (rows[findHeader(rows)] ?? []).map((c) => c.trim().toLowerCase());
  if (header.includes('connected on') || (header.includes('url') && header.includes('position')))
    return 'linkedin';
  if (
    header.some((h) => /^e-mail \d+ - value$|^phone \d+ - value$/.test(h)) ||
    header.includes('given name') ||
    header.includes('organization name') ||
    header.includes('labels')
  )
    return 'google';
  return 'csv';
}

export interface ParsedImport {
  format: ImportFormat;
  contacts: ImportedContact[];
  /** Rows dropped for having no name. */
  skipped: number;
}

/** Read a whole export file. Rows with no name at all are skipped and counted. */
export function parseContactsFile(text: string): ParsedImport {
  const format = detectImportFormat(text);
  let contacts: ImportedContact[];
  let total: number;
  if (format === 'vcard') {
    contacts = parseVCards(text);
    total = (text.match(/^BEGIN:VCARD/gim) ?? []).length;
  } else {
    const rows = parseCsv(text);
    const h = findHeader(rows);
    const header = rows[h] ?? [];
    const body = rows.slice(h + 1).filter((r) => r.some((c) => c.trim()));
    total = body.length;
    const read =
      format === 'google' ? fromGoogle : format === 'linkedin' ? fromLinkedIn : fromGenericCsv;
    contacts = read(header, body);
  }
  contacts = contacts.map(tidyContact).filter((c): c is ImportedContact => c !== null);
  return { format, contacts, skipped: Math.max(0, total - contacts.length) };
}

/** Trim, drop empty or repeated details, and make sure there's a first name. */
export function tidyContact(c: ImportedContact): ImportedContact | null {
  const dedupe = (list: ContactDetail[], kind: 'email' | 'phone' | 'url' | 'address') => {
    const seen = new Set<string>();
    return list
      .map((d) => ({ value: d.value.trim(), label: d.label?.trim() || null }))
      .filter((d) => {
        if (!d.value) return false;
        const k = normalizeContact(kind, d.value) ?? d.value;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
  };
  const out: ImportedContact = {
    ...c,
    firstName: c.firstName.trim(),
    lastName: c.lastName?.trim() || null,
    nickname: c.nickname?.trim() || null,
    company: c.company?.trim() || null,
    title: c.title?.trim() || null,
    emails: dedupe(c.emails, 'email').filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.value)),
    phones: dedupe(c.phones, 'phone'),
    links: dedupe(c.links, 'url'),
    addresses: dedupe(c.addresses, 'address'),
    note: c.note?.trim() || null,
    groups: [...new Set(c.groups.map((g) => g.trim()).filter(Boolean))],
  };
  if (!out.firstName && out.lastName) {
    out.firstName = out.lastName;
    out.lastName = null;
  }
  if (!out.firstName) {
    // Only an email: use the part before the @ as a placeholder name.
    const email = out.emails[0]?.value;
    if (!email) return null;
    const local = email
      .split('@')[0]!
      .split(/[._-]+/)
      .filter(Boolean);
    if (local.length === 0) return null;
    const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
    out.firstName = cap(local[0]!);
    out.lastName = local.length > 1 ? local.slice(1).map(cap).join(' ') : null;
  }
  return out;
}

/** The normalized emails, phones and links of a contact, for matching. */
export function contactKeys(c: Pick<ImportedContact, 'emails' | 'phones' | 'links'>): string[] {
  const keys: string[] = [];
  for (const e of c.emails) keys.push(`email:${normalizeContact('email', e.value)}`);
  for (const p of c.phones) {
    const k = phoneKey(p.value);
    if (k) keys.push(`phone:${k}`);
  }
  for (const l of c.links) keys.push(`url:${normalizeContact('url', l.value)}`);
  return keys;
}

/**
 * Fold rows of one file that are the same person (they share an email,
 * phone or profile) into one, so an import never makes two of someone.
 */
export function combineContacts(list: ImportedContact[]): ImportedContact[] {
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const owner = new Map<string, number>();
  list.forEach((c, i) => {
    for (const k of contactKeys(c)) {
      const j = owner.get(k);
      if (j === undefined) owner.set(k, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, ImportedContact[]>();
  list.forEach((c, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), c]);
  });
  return [...groups.values()].map((g) =>
    g.slice(1).reduce((a, b) => {
      const merged: ImportedContact = { ...a };
      for (const k of Object.keys(a) as (keyof ImportedContact)[]) {
        const av = a[k];
        const bv = b[k];
        if (Array.isArray(av) && Array.isArray(bv)) {
          (merged as unknown as Record<string, unknown>)[k] = [...av, ...bv];
        } else if ((av === null || av === '') && bv !== null && bv !== '') {
          (merged as unknown as Record<string, unknown>)[k] = bv;
        }
      }
      if (a.note && b.note && a.note !== b.note) merged.note = `${a.note}\n\n${b.note}`;
      return tidyContact(merged) ?? merged;
    }, g[0]!),
  );
}
