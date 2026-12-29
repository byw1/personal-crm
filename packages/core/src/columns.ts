/**
 * Moving in from another CRM or any spreadsheet: which column is what. The
 * names are guessed from the header and the cells under it, the owner
 * corrects the guess, and the rows become contacts (one row per person) or
 * history (one row per call, meeting or note).
 */
import { emptyContact, tidyContact, type ContactDetail, type ImportedContact } from './contacts.js';
import { parseAnyDay, parseTimeOfDay, isoDate, type DateOrder } from './day-guess.js';
import { splitName } from './people.js';
import { MAX_FIELD_NAME, parseFieldValue, type FieldKind, type FieldShape } from './fields.js';

export const COLUMN_FIELDS = {
  skip: 'Don’t import',
  extra: 'Keep in a note',
  newField: 'New field',
  fullName: 'Full name',
  firstName: 'First name',
  lastName: 'Last name',
  nickname: 'Nickname',
  email: 'Email',
  phone: 'Phone',
  link: 'Website or profile',
  company: 'Company',
  title: 'Job title',
  address: 'Address',
  city: 'City',
  region: 'State or region',
  country: 'Country',
  birthday: 'Birthday',
  note: 'Note',
  tags: 'Tags',
  circle: 'Circle',
  howWeMet: 'How you met',
  metOn: 'Date you met',
  lastContact: 'Last in touch',
} as const;
export type ColumnField = keyof typeof COLUMN_FIELDS;

/** A custom field that's already here. */
export interface KnownField extends FieldShape {
  id: string;
  name: string;
}
/** One of ours, or a custom field as `field:<id>`. */
export type ColumnChoice = ColumnField | `field:${string}`;

/** Fields one column at most can fill; the rest may repeat (two emails, two phones). */
const SINGLE = new Set<ColumnField>([
  'fullName',
  'firstName',
  'lastName',
  'nickname',
  'company',
  'title',
  'city',
  'region',
  'country',
  'birthday',
  'circle',
  'metOn',
  'lastContact',
]);

export const HISTORY_FIELDS = {
  skip: 'Don’t import',
  person: 'Person’s name',
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Person’s email',
  phone: 'Person’s phone',
  date: 'Date',
  type: 'Type (call, meeting, note…)',
  subject: 'Subject',
  body: 'What was said',
} as const;
export type HistoryField = keyof typeof HISTORY_FIELDS;

/** Lower case, separators to spaces, and without the "Person - " that Pipedrive puts first. */
const tidyHeader = (h: string) =>
  h
    .toLowerCase()
    .replace(/[_\-–./:()[\]#*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(person|contact|primary) (?=\S)(?!owner|id\b|type|status|stage|source)/, '');

/** Bookkeeping from the old app that nobody wants on a person. */
const SKIP =
  /(^| )(id|uuid|guid|owner|created|create date|modified|updated|last (activity|modified|updated)|status|stage|source|avatar|photo|image|opt(ed)? (in|out)|unsubscribed|import(ed)?)( |$)/;

const PATTERNS: [ColumnField, RegExp][] = [
  [
    'lastContact',
    /^(last|latest) (contact|contacted|touch|touched|interaction|interacted|seen|spoke|spoken|met|talked|in touch|contact date|contacted date|interaction date|meeting|conversation)( date| on| at)?$|^date last contacted$/,
  ],
  ['birthday', /^(birthday|birth ?date|date of birth|dob|bday)$/],
  ['metOn', /^(met on|date met|first met|date you met|connected on|when we met|when met)$/],
  [
    'howWeMet',
    /^(how (we|you|i) met|how met|where we met|met (at|through|via)|introduced by|intro(duction)?)$/,
  ],
  ['firstName', /^(first|given|fore) ?names?$|^first$|^vorname$|^nombre$|^prénom$/],
  ['lastName', /^(last|family|sur) ?names?$|^last$|^nachname$|^apellidos?$|^nom de famille$/],
  ['nickname', /^(nick ?name|goes by|preferred name|alias)$/],
  ['fullName', /^(full |display |contact |person )?name$|^(contact|person|people|who)$/],
  [
    'email',
    /^((work|home|personal|business|other|primary|secondary|main|professional) )?e ?mails?( ?address(es)?)?( (work|home|personal|business|other|primary|secondary|\d+))*( address)?$/,
  ],
  [
    'phone',
    /^((work|home|personal|business|other|primary|mobile|cell|main|office|direct) )*(tele)?(phone|mobile|cell|whatsapp|tel)( ?numbers?)?( (work|home|mobile|cell|personal|business|other|primary|\d+))*$/,
  ],
  [
    'link',
    /linkedin|twitter|instagram|facebook|github|^(personal |home ?)?(web ?site|web ?page|url|x|social|profile|link)s?( url)?( \d+)?$/,
  ],
  ['title', /^(job |position |role )?title$|^(position|role|job|occupation)$/],
  [
    'company',
    /^(associated |current |primary )?(company|organi[sz]ation|employer|account|workplace|business|firm)( name)?s?$/,
  ],
  ['city', /^((home|business|work|mailing|other) )?(city|town|location|based in|lives in)$/],
  [
    'region',
    /^((home|business|work|mailing|other) )?(state|region|province|county|state region|state province)$/,
  ],
  ['country', /^((home|business|work|mailing|other) )?country( region)?$/],
  [
    'address',
    /^((home|business|work|mailing|full|postal|street|other) )*(address|street)( (home|work|\d+))?$/,
  ],
  ['tags', /^(tags?|labels?|groups?|categor(y|ies)|lists?|segments?)( names?)?$/],
  ['circle', /^(circles?|closeness|tier|relationship (strength|level|tier))$/],
  ['note', /^(notes?|comments?|description|about|bio|summary|background|memo|remarks)( \d+)?$/],
];

const HISTORY_PATTERNS: [HistoryField, RegExp][] = [
  ['firstName', /^first ?name$/],
  ['lastName', /^last ?name$/],
  ['email', /^(contact |person |associated )?e ?mail( address)?$|^(to|from|with) e ?mail$/],
  ['phone', /^(contact |person )?(phone|mobile|number|phone number)$/],
  [
    'date',
    /^((activity|interaction|note|meeting|call|due|start|event|created?|occurred|logged) )?(date|time|day|when|on|at|timestamp|date time|datetime)$|^(created|occurred|happened|logged)( (at|on))?$/,
  ],
  ['type', /^((activity|interaction|note|event|engagement) )?(type|kind|channel|method|medium)$/],
  ['subject', /^((activity|meeting|call|note|email) )?(subject|title|name of activity|topic)$/],
  [
    'body',
    /^((activity|interaction|meeting|call|note) )?(notes?|body|text|content|description|details|summary|comments?|message)$/,
  ],
  [
    'person',
    /^(full |contact |person |associated contact ?|display )?names?$|^(contacts?|persons?|people|who|with|associated contacts?|attendees?|participants?)$/,
  ],
];

const isEmail = (v: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v);
const isProfile = (v: string) =>
  /^(https?:\/\/)?(www\.)?(\w+\.)?(linkedin|twitter|x|instagram|facebook|github)\.com\//i.test(v);
/** Written like a phone: a plain run of digits could as well be an id. */
const isPhone = (v: string) =>
  /^\+?[\d\s().-]{7,20}$/.test(v) &&
  /^\+|[\s().-]/.test(v) &&
  !/^\d{1,4}[-.]\d{1,2}[-.]\d{1,4}/.test(v);

function cells(rows: string[][], at: number, max = 50): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const v = r[at]?.trim();
    if (v) out.push(v);
    if (out.length >= max) break;
  }
  return out;
}
const most = (list: string[], test: (v: string) => boolean) =>
  list.length > 0 && list.filter(test).length >= list.length * 0.6;

/** The field a column would be: our own export writes "City (custom)" when "City" is taken. */
export const fieldNameFrom = (header: string) =>
  header
    .replace(/\s*\(custom\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FIELD_NAME)
    .trim();

const findKnown = (known: readonly KnownField[], header: string) => {
  const name = fieldNameFrom(header).toLowerCase();
  return known.find((k) => k.name.toLowerCase() === name);
};

/** What kind of field these cells would make. Text unless every one of them fits. */
export function guessFieldKind(sample: string[]): FieldKind {
  const all = (test: (v: string) => boolean) => sample.length > 0 && sample.every(test);
  const fits = (kind: FieldKind) =>
    all((v) => 'value' in parseFieldValue({ kind, options: [] }, v));
  // A column of 1s and 0s could be a count.
  if (fits('yesno') && !all((v) => /^[01]$/.test(v))) return 'yesno';
  // Leading zeros and plus signs are codes and phones, and would be lost.
  if (fits('number') && !sample.some((v) => /^(0\d|\+)/.test(v))) return 'number';
  if (all((v) => !!(parseAnyDay(v, 'mdy') ?? parseAnyDay(v, 'dmy')))) return 'date';
  if (fits('link') && all((v) => /^(https?:\/\/|www\.)/i.test(v))) return 'link';
  return 'text';
}

/** The custom field each column goes to, if it's one. */
export function columnFields(
  header: string[],
  rows: string[][],
  choices: readonly ColumnChoice[],
  known: readonly KnownField[],
): (Omit<KnownField, 'id'> | null)[] {
  return choices.map((c, i) => {
    if (c.startsWith('field:')) return known.find((k) => `field:${k.id}` === c) ?? null;
    if (c !== 'newField') return null;
    const name = fieldNameFrom(header[i] ?? '') || `Column ${i + 1}`;
    // Already have one by that name: it's the same field.
    return (
      findKnown(known, name) ?? {
        name,
        kind: guessFieldKind(cells(rows, i, Infinity)),
        options: [],
      }
    );
  });
}

/** A first guess at what each column is. */
export function guessColumns(
  header: string[],
  rows: string[][],
  known: readonly KnownField[] = [],
): ColumnChoice[] {
  const used = new Set<ColumnChoice>();
  const guesses = header.map((h, i): ColumnChoice => {
    const name = tidyHeader(h);
    const sample = cells(rows, i);
    if (sample.length === 0) return 'skip';
    const hit = PATTERNS.find(([, re]) => re.test(name))?.[0];
    const mine = findKnown(known, h);
    if (/\(custom\)\s*$/i.test(h)) return mine ? `field:${mine.id}` : 'newField';
    // "Email" that holds yes/no is a consent box, not an address.
    if (hit === 'email' && !sample.some((v) => v.includes('@'))) return 'skip';
    if (hit) return hit;
    if (mine) return `field:${mine.id}`;
    if (most(sample, isEmail) && !/owner/.test(name)) return 'email';
    if (most(sample, isProfile)) return 'link';
    if (SKIP.test(name)) return 'skip';
    if (most(sample, isPhone)) return 'phone';
    return 'extra';
  });
  return guesses.map((g) => {
    if (!SINGLE.has(g as ColumnField) && !g.startsWith('field:')) return g;
    if (used.has(g)) return 'extra';
    used.add(g);
    return g;
  });
}

export function guessHistoryColumns(header: string[], rows: string[][]): HistoryField[] {
  const used = new Set<HistoryField>();
  return header.map((h, i) => {
    const name = h
      .toLowerCase()
      .replace(/[_\-–./:()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const sample = cells(rows, i);
    if (!sample.length) return 'skip';
    const hit =
      HISTORY_PATTERNS.find(([, re]) => re.test(name))?.[0] ??
      (most(sample, isEmail) && !/owner|user/.test(name) ? 'email' : 'skip');
    if (hit === 'skip' || used.has(hit)) return 'skip';
    used.add(hit);
    return hit;
  });
}

/** Does this look like a list of calls and notes instead of a list of people? */
export function looksLikeHistory(header: string[], rows: string[][]): boolean {
  const h = new Set(guessHistoryColumns(header, rows));
  const who = h.has('person') || h.has('email') || h.has('firstName') || h.has('phone');
  const c = new Set(guessColumns(header, rows));
  const profile = c.has('company') || c.has('phone') || c.has('birthday') || c.has('city');
  return who && h.has('date') && (h.has('type') || h.has('body') || h.has('subject')) && !profile;
}

/** The cells of every column that holds dates, for `guessDateOrder`. */
export function dateCells(
  rows: string[][],
  fields: readonly (ColumnChoice | HistoryField)[],
  custom: readonly (FieldShape | null)[] = [],
): string[] {
  const at = fields.flatMap((f, i) =>
    f === 'birthday' ||
    f === 'metOn' ||
    f === 'lastContact' ||
    f === 'date' ||
    custom[i]?.kind === 'date'
      ? [i]
      : [],
  );
  return rows.flatMap((r) => at.map((i) => r[i]?.trim() ?? '').filter(Boolean));
}

const several = (v: string, by: RegExp) =>
  v
    .split(by)
    .map((s) => s.trim())
    .filter(Boolean);

/** "Work Email" → work, "Mobile Phone" → mobile, "LinkedIn URL" → LinkedIn. */
function labelFrom(header: string, value: string): string | null {
  const h = tidyHeader(header);
  const site = `${h} ${value}`.match(/linkedin|twitter|instagram|facebook|github/i)?.[0];
  if (site)
    return {
      linkedin: 'LinkedIn',
      twitter: 'Twitter',
      instagram: 'Instagram',
      facebook: 'Facebook',
      github: 'GitHub',
    }[site.toLowerCase()]!;
  if (/\b(mobile|cell)\b/.test(h)) return 'mobile';
  if (/\b(work|business|office|professional)\b/.test(h)) return 'work';
  if (/\b(home|personal)\b/.test(h)) return 'home';
  return null;
}

function birthdayFrom(v: string, order: DateOrder): ImportedContact['birthday'] {
  const none = v.match(/^--?(\d{1,2})-?(\d{1,2})$/);
  const short = v.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  let day: string | null;
  let hasYear = true;
  if (none || short) {
    const m = (none ?? short)!;
    const [a, b] = [Number(m[1]), Number(m[2])];
    day = none || order === 'mdy' ? isoDate(2000, a, b) : isoDate(2000, b, a);
    hasYear = false;
  } else {
    day = parseAnyDay(v, order);
    if (!day) {
      // "April 12", "12 April"
      day = parseAnyDay(`${v}, 2000`, order) ?? parseAnyDay(`${v} 2000`, order);
      hasYear = false;
    }
  }
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  // 1604 and 1900 are how some apps write "no year".
  return { month: m, day: d, year: hasYear && y > 1900 ? y : null };
}

export interface MappedContacts {
  contacts: ImportedContact[];
  /** Rows with no name or email. */
  skipped: number;
  /** Cells that didn't fit their column (a date that can't be read). They're kept in the note. */
  misfits: number;
}

/** Turn rows into contacts with the columns as matched up. */
export function contactsFromColumns(
  header: string[],
  rows: string[][],
  fields: readonly ColumnChoice[],
  order: DateOrder,
  known: readonly KnownField[] = [],
): MappedContacts {
  const out: MappedContacts = { contacts: [], skipped: 0, misfits: 0 };
  const customAt = columnFields(header, rows, fields, known);
  for (const row of rows) {
    if (!row.some((v) => v.trim())) continue;
    const c: ImportedContact = {
      ...emptyContact(),
      circle: null,
      lastContact: null,
      custom: [],
    };
    const notes: string[] = [];
    const extras: string[] = [];
    let full = '';
    const add = (list: ContactDetail[], value: string, header: string) =>
      list.push({ value, label: labelFrom(header, value) });
    fields.forEach((field, i) => {
      const v = row[i]?.trim();
      if (!v || field === 'skip') return;
      const name = header[i]?.trim() || `Column ${i + 1}`;
      const misfit = () => {
        out.misfits++;
        extras.push(`${name}: ${v}`);
      };
      const own = customAt[i];
      if (own) {
        const day = own.kind === 'date' ? parseAnyDay(v, order) : null;
        const parsed = parseFieldValue(own, day ?? v);
        // Two columns can share a name; the second one goes in the note.
        if ('value' in parsed && parsed.value && !c.custom!.some((x) => x.name === own.name))
          c.custom!.push({
            name: own.name,
            kind: own.kind,
            options: own.options,
            value: parsed.value,
          });
        else misfit();
        return;
      }
      const ours = field as ColumnField;
      switch (ours) {
        case 'skip':
          break;
        case 'extra':
        case 'newField':
          extras.push(`${name}: ${v}`);
          break;
        case 'fullName':
          full = v;
          break;
        case 'email':
          for (const e of several(v, /[\s,;|]+/)) add(c.emails, e.replace(/^mailto:/i, ''), name);
          break;
        case 'phone':
          for (const p of several(v, /[,;|\n]+/)) add(c.phones, p, name);
          break;
        case 'link':
          for (const l of several(v, /[\s,;|]+/)) add(c.links, l, name);
          break;
        case 'address':
          add(c.addresses, v.replace(/\s*\n\s*/g, ', '), name);
          break;
        case 'tags':
          c.groups.push(...several(v, /[,;|\n]+/));
          break;
        case 'note':
          notes.push(v);
          break;
        case 'howWeMet':
          c.howWeMet = c.howWeMet ? `${c.howWeMet}. ${v}` : v;
          break;
        case 'birthday':
          c.birthday = birthdayFrom(v, order);
          if (!c.birthday) misfit();
          break;
        case 'metOn':
        case 'lastContact':
          c[ours] = parseAnyDay(v, order);
          if (!c[ours]) misfit();
          break;
        default:
          c[ours] = v;
      }
    });
    if (full && !c.firstName && !c.lastName) {
      // "Lee, Sam" is how address books sort.
      const m = full.match(/^([^,]+),\s*([^,]+)$/);
      Object.assign(c, m ? { firstName: m[2]!, lastName: m[1]! } : splitName(full));
    }
    if (extras.length) notes.push(extras.join('  \n'));
    c.note = notes.join('\n\n') || null;
    const tidy = tidyContact(c);
    if (tidy) out.contacts.push(tidy);
    else out.skipped++;
  }
  return out;
}

export type HistoryKind =
  'call' | 'text' | 'meet' | 'video' | 'email' | 'social' | 'other' | 'note';

export interface HistoryItem {
  who: { name: string | null; email: string | null; phone: string | null };
  /** `YYYY-MM-DD`. */
  day: string;
  time: string | null;
  kind: HistoryKind;
  body: string | null;
}

/** The old app's word for it, as one of ours. No type at all is a note. */
export function historyKind(raw: string): HistoryKind {
  const v = raw.toLowerCase();
  if (!v.trim() || /note|memo|comment/.test(v)) return 'note';
  if (/video|zoom|facetime|google meet|teams/.test(v)) return 'video';
  if (/call|phone/.test(v)) return 'call';
  if (/e-?mail/.test(v)) return 'email';
  if (/text|sms|whatsapp|imessage|telegram|signal|chat/.test(v)) return 'text';
  if (/linkedin|social|twitter|instagram|facebook|\bdm\b/.test(v)) return 'social';
  if (/meet|lunch|coffee|dinner|drink|breakfast|visit|in person|event|party/.test(v)) return 'meet';
  return 'other';
}

/** Turn rows into dated touches and notes. Rows with no person or date are counted and dropped. */
export function historyFromColumns(
  rows: string[][],
  fields: readonly HistoryField[],
  order: DateOrder,
): { items: HistoryItem[]; skipped: number } {
  const items: HistoryItem[] = [];
  let skipped = 0;
  const has = new Set(fields);
  for (const row of rows) {
    if (!row.some((v) => v.trim())) continue;
    const get = (f: HistoryField) => {
      const i = fields.indexOf(f);
      return i < 0 ? '' : (row[i]?.trim() ?? '');
    };
    const name = get('person') || [get('firstName'), get('lastName')].filter(Boolean).join(' ');
    const who = { name: name || null, email: get('email') || null, phone: get('phone') || null };
    const day = parseAnyDay(get('date'), order);
    const body = [get('subject'), get('body')].filter(Boolean).join('\n\n') || null;
    const kind = historyKind(get('type'));
    if ((!who.name && !who.email && !who.phone) || !day || (kind === 'note' && !body)) {
      skipped++;
      continue;
    }
    items.push({
      who,
      day,
      time: parseTimeOfDay(get('date')),
      kind: has.has('type') ? kind : 'note',
      body,
    });
  }
  return { items, skipped };
}
