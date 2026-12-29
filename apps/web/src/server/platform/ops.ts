import { eq, people, personTags, searchIndex, sql, tags, and, type Database } from '@crm/db';
import { addDays, fullName, guessContactKind, parseDay, todayIn } from '@crm/core/shared';
import * as m from '../model/mutations';
import { createField, setFieldValues } from '../model/fields';
import { filesForPerson } from '../model/files';
import { moveToTrash } from '../model/trash';
import { duePeople, dueReminders } from '../model/today';
import { isVisibleNote, isVisiblePerson, isVisibleReminder, visibleSearch } from './private';
import { capturePerson, resolvePerson, TOUCH_KINDS } from '../capture';
import {
  findCircle,
  findPersonByContact,
  notesJson,
  openTalkingPoints,
  personJson,
  remindersJson,
  touchesJson,
} from './data';

/**
 * The things the API, the MCP server and the browser extension can do, in
 * one place so they behave the same. Each takes plain input (from JSON),
 * checks it, and throws `InputError` with a sentence a person can act on.
 */

export class NotFound extends Error {}
export class Ambiguous extends Error {
  constructor(
    message: string,
    readonly candidates: { id: string; name: string }[],
  ) {
    super(message);
  }
}

type Body = Record<string, unknown>;

export const str = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
const strOrNull = (v: unknown) => (v === null ? null : str(v) || null);
const list = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map(str).filter(Boolean)
    : typeof v === 'string'
      ? v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

function requirePerson(db: Database, id: string) {
  const p = db.select().from(people).where(eq(people.id, id)).get();
  // Someone private answers exactly like someone who isn't here.
  if (!p || p.deletedAt || p.private) throw new NotFound('No one with that id.');
  return p;
}

/** A person id from an id, email, phone, link or name; ambiguous names list who matched. */
export function whoIs(db: Database, who: string): string {
  const q = who.trim();
  if (!q) throw new m.InputError('Say who: a name, email, phone or person id.');
  if (/^per_/.test(q)) return requirePerson(db, q).id;
  const found = resolvePerson(q, { byKey: true });
  if ('id' in found) return found.id;
  if (found.candidates.length) {
    throw new Ambiguous(
      `More than one match for “${q}”: ${found.candidates.map((c) => c.name).join(', ')}. Use the full name or the id.`,
      found.candidates,
    );
  }
  throw new NotFound(`No one called “${q}”.`);
}

/** Everything about one person an assistant or extension would want. */
export function personDetail(db: Database, id: string) {
  const person = personJson(db, id);
  if (!person) throw new NotFound('No one with that id.');
  return {
    ...person,
    talkingPoints: openTalkingPoints(db, id),
    reminders: remindersJson(db, { personId: id }),
    recentTouches: touchesJson(db, { personId: id, limit: 10 }),
    notes: notesJson(db, { personId: id, limit: 10 }),
    // Names only: what's in them is opened in the app.
    files: filesForPerson(db, id)
      .filter((f) => !f.noteId || isVisibleNote(db, f.noteId))
      .slice(0, 50)
      .map((f) => ({
        id: f.id,
        name: f.name,
        type: f.mime,
        size: f.size,
        noteId: f.noteId,
        addedAt: f.createdAt.toISOString(),
      })),
  };
}

/**
 * Add someone, or fill in who you already have (same email, phone or
 * profile link). Accepts `name` or `firstName`/`lastName`, plus email,
 * phone, company, title, link, note, city, tags, circle and custom `fields`.
 * If any of it is wrong, nobody is added.
 */
export function addPerson(db: Database, b: Body): { id: string; created: boolean } {
  return db.transaction((tx) => addPersonIn(tx as unknown as Database, b));
}

function addPersonIn(db: Database, b: Body): { id: string; created: boolean } {
  const name = str(b.name) || [str(b.firstName), str(b.lastName)].filter(Boolean).join(' ');
  const res = capturePerson({
    name,
    email: str(b.email),
    phone: str(b.phone),
    company: str(b.company),
    title: str(b.title),
    link: str(b.link) || str(b.linkedin) || str(b.url),
    note: str(b.note),
    text: str(b.text),
    byKey: true,
  });
  const patch: m.PersonPatch = {};
  if (str(b.city)) patch.city = str(b.city);
  if (str(b.summary)) patch.summary = str(b.summary);
  if (str(b.howWeMet)) patch.howWeMet = str(b.howWeMet);
  if (str(b.circle)) {
    const circleId = findCircle(db, str(b.circle));
    if (!circleId) throw new m.InputError(`No circle called “${str(b.circle)}”.`);
    patch.circleId = circleId;
  }
  if (Object.keys(patch).length) m.updatePerson(db, res.id, patch);
  const tagNames = list(b.tags);
  if (tagNames.length) m.addPersonTags(db, [res.id], tagNames);
  setFields(db, res.id, b);
  return { id: res.id, created: res.created };
}

/** `fields: { Diet: 'Vegan', 'Shoe size': null }`: sets those, leaves the rest alone. */
function setFields(db: Database, id: string, b: Body): void {
  if (b.fields === undefined) return;
  if (!b.fields || typeof b.fields !== 'object' || Array.isArray(b.fields)) {
    throw new m.InputError('fields is an object, like { "Diet": "Vegan" }.');
  }
  setFieldValues(db, id, b.fields as Record<string, unknown>);
}

/** Add a custom field everyone can have. */
export function addField(db: Database, b: Body): string {
  return createField(db, { name: str(b.name), kind: str(b.kind), options: list(b.options) });
}

const PATCHABLE = [
  'firstName',
  'lastName',
  'nickname',
  'summary',
  'howWeMet',
  'city',
  'region',
  'country',
] as const;

export function editPerson(db: Database, id: string, b: Body): void {
  requirePerson(db, id);
  const patch: m.PersonPatch = {};
  for (const k of PATCHABLE) if (k in b) patch[k] = strOrNull(b[k]) as never;
  if ('starred' in b) patch.starred = !!b.starred;
  if ('archived' in b) patch.archivedAt = b.archived ? new Date() : null;
  if ('cadenceDays' in b) {
    const n = b.cadenceDays === null ? null : Number(b.cadenceDays);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 3650)) {
      throw new m.InputError('cadenceDays is a whole number of days (0 = never), or null.');
    }
    patch.cadenceDays = n;
  }
  if ('circle' in b) {
    const v = str(b.circle);
    const circleId = v ? findCircle(db, v) : null;
    if (v && !circleId) throw new m.InputError(`No circle called “${v}”.`);
    patch.circleId = circleId;
  }
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    if (Object.keys(patch).length) m.updatePerson(t, id, patch);
    setFields(t, id, b);
    const email = str(b.addEmail);
    if (email && !findPersonByContact(t, { email })) {
      m.addContact(t, id, { kind: 'email', value: email });
    }
    const phone = str(b.addPhone);
    if (phone && !findPersonByContact(t, { phone })) {
      m.addContact(t, id, { kind: 'phone', value: phone });
    }
    const link = str(b.addLink);
    if (link && !findPersonByContact(t, { link })) {
      m.addContact(t, id, {
        kind: guessContactKind(link) === 'social' ? 'social' : 'url',
        value: link,
        label: /linkedin\.com/i.test(link) ? 'LinkedIn' : null,
      });
    }
    const add = list(b.addTags ?? b.tags);
    if (add.length) m.addPersonTags(t, [id], add);
    for (const name of list(b.removeTags)) {
      const tag = t
        .select({ id: tags.id })
        .from(tags)
        .where(sql`${tags.name} = ${name} collate nocase`)
        .get();
      if (tag) {
        t.delete(personTags)
          .where(and(eq(personTags.personId, id), eq(personTags.tagId, tag.id)))
          .run();
      }
    }
  });
}

export function trashPerson(db: Database, id: string): void {
  requirePerson(db, id);
  moveToTrash(db, 'person', id);
}

export function addNote(db: Database, id: string, b: Body): string {
  requirePerson(db, id);
  return m.createNote(db, { body: str(b.body) || str(b.note), personId: id, pinned: !!b.pinned });
}

function touchKind(v: unknown): m.TouchKind {
  const k = str(v).toLowerCase() || 'other';
  if (!(TOUCH_KINDS as readonly string[]).includes(k)) {
    throw new m.InputError(`kind is one of ${TOUCH_KINDS.join(', ')}.`);
  }
  return k as m.TouchKind;
}

function when(v: unknown): Date | undefined {
  const s = str(v);
  if (!s) return undefined;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new m.InputError('occurredAt must be an ISO date or time.');
  return d;
}

export function logTouch(db: Database, personIds: string[], b: Body): string {
  for (const id of personIds) requirePerson(db, id);
  return m.logTouch(db, {
    personIds,
    kind: touchKind(b.kind),
    body: str(b.note) || str(b.body) || null,
    occurredAt: when(b.occurredAt ?? b.at),
  });
}

export function addReminder(db: Database, personId: string | null, b: Body): string {
  if (personId) requirePerson(db, personId);
  let dueOn = str(b.dueOn ?? b.due);
  if (!dueOn && b.inDays !== undefined) {
    const n = Number(b.inDays);
    if (!Number.isInteger(n) || n < 0) throw new m.InputError('inDays is a whole number.');
    dueOn = addDays(todayIn(), n);
  }
  if (!dueOn) dueOn = todayIn();
  if (!parseDay(dueOn)) throw new m.InputError('dueOn is a day like 2026-12-31.');
  const repeat = str(b.repeat) || 'none';
  if (!['none', 'weekly', 'monthly', 'yearly'].includes(repeat)) {
    throw new m.InputError('repeat is none, weekly, monthly or yearly.');
  }
  return m.addReminder(db, {
    personId,
    title: str(b.title),
    dueOn,
    repeat: repeat as m.ReminderRepeat,
  });
}

export function completeReminder(db: Database, id: string): { nextId: string | null } {
  const r = remindersJson(db, { ids: [id] })[0];
  if (!r) throw new NotFound('No reminder with that id.');
  return { nextId: m.completeReminder(db, id, todayIn()) };
}

export function addTalkingPoint(db: Database, id: string, b: Body): string {
  requirePerson(db, id);
  return m.addTalkingPoint(db, id, str(b.body) || str(b.text));
}

/** Who to reach out to and what's due, like the Today page. */
export function today(db: Database, now = new Date()) {
  const day = todayIn(undefined, now);
  return {
    date: day,
    dueToReachOut: duePeople(db, now)
      .filter((p) => isVisiblePerson(db, p.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        circle: p.circle?.name ?? null,
        lastTouchAt: p.lastTouchAt ? p.lastTouchAt.toISOString() : null,
        daysOverdue: Math.max(0, -p.dueInDays),
        openTalkingPoints: p.openPoints,
      })),
    reminders: dueReminders(db, day)
      .filter((r) => isVisibleReminder(db, r.id))
      .map((r) => ({
        id: r.id,
        title: r.title,
        dueOn: r.dueOn,
        daysLate: r.lateBy,
        person: r.person,
      })),
  };
}

export function search(db: Database, q: string, limit = 20) {
  if (!q.trim()) throw new m.InputError('Give something to search for (q).');
  const max = Math.min(Math.max(limit, 1), 50);
  return searchIndex(db, q, { limit: max, only: visibleSearch });
}

/** For the browser extension: is the person on this page already here? */
export function lookup(db: Database, b: Body) {
  const id = findPersonByContact(db, {
    email: str(b.email),
    phone: str(b.phone),
    link: str(b.link) || str(b.url),
  });
  if (id) return { person: personDetail(db, id), candidates: [] };
  const name = str(b.name);
  if (!name) return { person: null, candidates: [] };
  const found = resolvePerson(name, { byKey: true });
  if ('id' in found) {
    // A name alone is a guess: offer it, don't claim it.
    return { person: null, candidates: [found] };
  }
  return { person: null, candidates: found.candidates };
}

export { fullName };
