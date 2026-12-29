/**
 * Everything out, in three shapes: JSON (every table, for a full backup or
 * moving to another tool), CSV (one row per person, for a spreadsheet) and
 * vCard (for Apple Contacts, Google Contacts or a phone). Reads only.
 */
import {
  and,
  circles,
  companies,
  companyTags,
  contactMethods,
  customFields,
  customValues,
  emailMessages,
  emailPeople,
  eq,
  files,
  importantDates,
  inArray,
  isNull,
  noteMentions,
  notes,
  people,
  personTags,
  positions,
  relationships,
  reminders,
  tags,
  talkingPoints,
  touchPeople,
  touches,
  type Database,
  type Person,
} from '@crm/db';
import { BRAND } from '@crm/brand';
import { toCsv, toVCard, type ContactDetail } from '@crm/core';
import { firstBy, groupBy } from '@/lib/group';
import { readFile } from './files';
import { MAX_ZIP_BYTES, MAX_ZIP_FILES, zipParts } from '../platform/zip';
import { InputError } from './mutations';
import { fieldValuesFor, listFields } from './fields';

export type ExportFormat = 'json' | 'zip' | 'csv' | 'vcard';

export function exportJson(db: Database): string {
  const data = {
    app: BRAND.name,
    format: 1,
    exportedAt: new Date().toISOString(),
    tables: {
      people: db.select().from(people).all(),
      contact_methods: db.select().from(contactMethods).all(),
      companies: db.select().from(companies).all(),
      positions: db.select().from(positions).all(),
      circles: db.select().from(circles).all(),
      tags: db.select().from(tags).all(),
      person_tags: db.select().from(personTags).all(),
      company_tags: db.select().from(companyTags).all(),
      relationships: db.select().from(relationships).all(),
      important_dates: db.select().from(importantDates).all(),
      touches: db.select().from(touches).all(),
      touch_people: db.select().from(touchPeople).all(),
      notes: db.select().from(notes).all(),
      note_mentions: db.select().from(noteMentions).all(),
      talking_points: db.select().from(talkingPoints).all(),
      reminders: db.select().from(reminders).all(),
      custom_fields: db.select().from(customFields).all(),
      custom_values: db.select().from(customValues).all(),
      files: db.select().from(files).all(),
      email_messages: db.select().from(emailMessages).all(),
      email_people: db.select().from(emailPeople).all(),
    },
  };
  return JSON.stringify(data, null, 2);
}

/**
 * Everything as a zip: `data.json` (the JSON export) and each file under
 * `files/`, named by its id so `data.json` leads to it. Made a piece at a
 * time, reading one file at once.
 */
export function exportZip(db: Database): Generator<Buffer> {
  const rows = db.select().from(files).all();
  const total = rows.reduce((n, f) => n + f.size + 500, 0);
  if (rows.length >= MAX_ZIP_FILES || total > MAX_ZIP_BYTES * 0.95) {
    throw new InputError(
      'There’s too much for one zip file. Use a backup instead: it has everything, files included.',
    );
  }
  const json = exportJson(db);
  return zipParts(
    (function* (): Generator<[string, () => Uint8Array]> {
      yield ['data.json', () => Buffer.from(json, 'utf8')];
      for (const f of rows) {
        yield [`files/${f.id}/${f.name}`, () => readFile(db, f.id) ?? Buffer.alloc(0)];
      }
    })(),
  );
}

interface FullPerson {
  person: Person;
  circle: string | null;
  company: string | null;
  title: string | null;
  emails: ContactDetail[];
  phones: ContactDetail[];
  links: ContactDetail[];
  addresses: ContactDetail[];
  birthday: { month: number; day: number; year: number | null } | null;
  tags: string[];
}

/** People who aren't in the trash (or just these ids), with their details gathered. */
function gather(db: Database, ids?: string[]): FullPerson[] {
  const where = ids
    ? and(isNull(people.deletedAt), inArray(people.id, ids))
    : isNull(people.deletedAt);
  const rows = db
    .select()
    .from(people)
    .where(where)
    .orderBy(people.firstName, people.lastName)
    .all();
  const circleName = new Map(
    db
      .select()
      .from(circles)
      .all()
      .map((c) => [c.id, c.name]),
  );
  const methods = db.select().from(contactMethods).orderBy(contactMethods.sort).all();
  const jobs = db
    .select({
      personId: positions.personId,
      title: positions.title,
      endedOn: positions.endedOn,
      company: companies.name,
    })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .all();
  const dates = db.select().from(importantDates).all();
  const tagRows = db
    .select({ personId: personTags.personId, name: tags.name })
    .from(personTags)
    .innerJoin(tags, eq(tags.id, personTags.tagId))
    .all();
  // Grouped once: looking through every row for each person took a second
  // with 5,000 people, and four times that with twice as many.
  const methodsOf = groupBy(methods, (m) => m.personId);
  const jobOf = firstBy(
    jobs.filter((j) => !j.endedOn),
    (j) => j.personId,
  );
  const birthdayOf = firstBy(
    dates.filter((d) => d.kind === 'birthday'),
    (d) => d.personId,
  );
  const tagsOf = groupBy(tagRows, (t) => t.personId);
  return rows.map((p) => {
    const mine = methodsOf.get(p.id) ?? [];
    const pick = (kinds: string[]) =>
      mine
        .filter((m) => kinds.includes(m.kind))
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
        .map((m) => ({ value: m.value, label: m.label }));
    const job = jobOf.get(p.id) ?? null;
    const bday = birthdayOf.get(p.id);
    return {
      person: p,
      circle: p.circleId ? (circleName.get(p.circleId) ?? null) : null,
      company: job?.company ?? null,
      title: job?.title ?? null,
      emails: pick(['email']),
      phones: pick(['phone']),
      links: pick(['url', 'social']),
      addresses: pick(['address']),
      birthday: bday ? { month: bday.month, day: bday.day, year: bday.year } : null,
      tags: (tagsOf.get(p.id) ?? []).map((t) => t.name),
    };
  });
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
const list = (l: ContactDetail[]) => l.map((d) => d.value).join('; ');

/**
 * One row per person, with a column for each custom field at the end. The first email and phone get their own columns, so it re-imports.
 */
export function exportCsv(db: Database, ids?: string[]): string {
  const header = [
    'First Name',
    'Last Name',
    'Nickname',
    'Company',
    'Title',
    'Email',
    'Phone',
    'Other Emails',
    'Other Phones',
    'Links',
    'Addresses',
    'City',
    'Region',
    'Country',
    'Birthday',
    'Circle',
    'Tags',
    'How We Met',
    'Met On',
    'Last Touch',
    'Summary',
    'Starred',
    'Archived',
    'ID',
  ];
  const fields = listFields(db);
  const values = fieldValuesFor(db, ids);
  // A field called "City" mustn't pass for the built-in column.
  const taken = new Set(header.map((h) => h.toLowerCase()));
  header.push(
    ...fields.map((f) => (taken.has(f.name.toLowerCase()) ? `${f.name} (custom)` : f.name)),
  );
  const rows = gather(db, ids).map((f) => {
    const p = f.person;
    const b = f.birthday;
    return [
      p.firstName,
      p.lastName,
      p.nickname,
      f.company,
      f.title,
      f.emails[0]?.value,
      f.phones[0]?.value,
      list(f.emails.slice(1)),
      list(f.phones.slice(1)),
      list(f.links),
      list(f.addresses),
      p.city,
      p.region,
      p.country,
      b
        ? `${b.year ?? '-'}-${String(b.month).padStart(2, '0')}-${String(b.day).padStart(2, '0')}`
        : '',
      f.circle,
      f.tags.join('; '),
      p.howWeMet,
      p.metOn,
      day(p.lastTouchAt),
      p.summary,
      p.starred ? 'yes' : '',
      p.archivedAt ? 'yes' : '',
      p.id,
      ...fields.map((x) => values.get(p.id)?.get(x.id)),
    ];
  });
  return toCsv([header, ...rows]);
}

export function exportVCards(db: Database, ids?: string[]): string {
  return gather(db, ids)
    .map((f) =>
      toVCard({
        uid: f.person.id,
        firstName: f.person.firstName,
        lastName: f.person.lastName,
        nickname: f.person.nickname,
        company: f.company,
        title: f.title,
        summary: f.person.summary,
        emails: f.emails,
        phones: f.phones,
        links: f.links,
        addresses: f.addresses,
        birthday: f.birthday,
        tags: f.tags,
      }),
    )
    .join('');
}
