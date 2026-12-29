import {
  and,
  asc,
  circles,
  companies,
  contactMethods,
  desc,
  eq,
  inArray,
  isNull,
  notes,
  people,
  personTags,
  positions,
  reminders,
  searchIndex,
  sql,
  tags,
  talkingPoints,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { firstBy, groupBy } from '@/lib/group';
import {
  visibleNote,
  visiblePerson,
  visibleReminder,
  visibleSearch,
  visibleTouch,
} from './private';
import {
  effectiveCadence,
  fullName,
  normalizeContact,
  phoneKey,
  touchHealth,
} from '@crm/core/shared';
import { fieldValuesFor, listFields } from '../model/fields';

/**
 * Read side of the public API, the MCP server and webhooks: plain JSON shapes
 * that stay stable, whatever the pages do. Every function takes the database,
 * so tests run them against an in-memory one. Private people, and whatever
 * involves them, never come out of here (see ./private.ts).
 */

export interface PersonJson {
  id: string;
  name: string;
  firstName: string;
  lastName: string | null;
  nickname: string | null;
  summary: string | null;
  company: string | null;
  title: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  circle: { id: string; name: string } | null;
  tags: string[];
  emails: string[];
  phones: string[];
  links: string[];
  /** Custom fields that are filled in, by name. */
  fields: Record<string, string | number | boolean>;
  starred: boolean;
  archived: boolean;
  howWeMet: string | null;
  cadenceDays: number | null;
  /** `ok`, `soon`, `due`, or `none` (no cadence). */
  health: string;
  dueInDays: number | null;
  lastTouchAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Full JSON for these people, in the order given. Trashed and private people are left out. */
export function peopleJson(db: Database, ids: string[]): PersonJson[] {
  if (ids.length === 0) return [];
  const out: PersonJson[] = [];
  // SQLite caps bound parameters; 500 at a time is well under it.
  for (let i = 0; i < ids.length; i += 500) {
    out.push(...peopleChunk(db, ids.slice(i, i + 500)));
  }
  return out;
}

function peopleChunk(db: Database, ids: string[]): PersonJson[] {
  const rows = db
    .select({ p: people, c: circles })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(and(inArray(people.id, ids), isNull(people.deletedAt), visiblePerson))
    .all();
  const contactRows = db
    .select()
    .from(contactMethods)
    .where(inArray(contactMethods.personId, ids))
    .orderBy(desc(contactMethods.isPrimary), asc(contactMethods.sort))
    .all();
  const tagRows = db
    .select({ personId: personTags.personId, name: tags.name })
    .from(personTags)
    .innerJoin(tags, eq(tags.id, personTags.tagId))
    .where(inArray(personTags.personId, ids))
    .orderBy(sql`${tags.name} collate nocase`)
    .all();
  const jobRows = db
    .select({ personId: positions.personId, title: positions.title, company: companies.name })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(inArray(positions.personId, ids))
    .orderBy(sql`${positions.endedOn} is not null`, desc(positions.startedOn))
    .all();
  const jobOf = firstBy(jobRows, (j) => j.personId);
  const contactsOf = groupBy(contactRows, (r) => r.personId);
  const tagsOf = groupBy(tagRows, (t) => t.personId);
  const defs = listFields(db);
  const values = defs.length ? fieldValuesFor(db, ids) : null;
  const now = new Date();
  const byId = new Map<string, PersonJson>();
  for (const { p, c } of rows) {
    const cadence = effectiveCadence(p.cadenceDays, c?.cadenceDays);
    const h = touchHealth(p.lastTouchAt ?? p.createdAt, cadence, now, p.snoozedUntil);
    const job = jobOf.get(p.id);
    const mine = contactsOf.get(p.id) ?? [];
    byId.set(p.id, {
      id: p.id,
      name: fullName(p),
      firstName: p.firstName,
      lastName: p.lastName,
      nickname: p.nickname,
      summary: p.summary,
      company: job?.company ?? null,
      title: job?.title ?? null,
      city: p.city,
      region: p.region,
      country: p.country,
      circle: c ? { id: c.id, name: c.name } : null,
      tags: (tagsOf.get(p.id) ?? []).map((t) => t.name),
      emails: mine.filter((r) => r.kind === 'email').map((r) => r.value),
      phones: mine.filter((r) => r.kind === 'phone').map((r) => r.value),
      links: mine.filter((r) => r.kind === 'url' || r.kind === 'social').map((r) => r.value),
      fields: Object.fromEntries(
        defs.flatMap((f) => {
          const v = values?.get(p.id)?.get(f.id);
          if (v === undefined) return [];
          return [[f.name, f.kind === 'number' ? Number(v) : f.kind === 'yesno' ? v === 'yes' : v]];
        }),
      ),
      starred: p.starred,
      archived: !!p.archivedAt,
      howWeMet: p.howWeMet,
      cadenceDays: cadence,
      health: h.health,
      dueInDays: h.dueInDays,
      lastTouchAt: iso(p.lastTouchAt),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    });
  }
  return ids.map((id) => byId.get(id)).filter((p): p is PersonJson => !!p);
}

export function personJson(db: Database, id: string): PersonJson | null {
  return peopleJson(db, [id])[0] ?? null;
}

export interface ListPeopleQuery {
  q?: string;
  tag?: string;
  circle?: string;
  /** Only people overdue (`due`) or due within the next few days too (`soon`). */
  due?: 'due' | 'soon';
  /** Only these people, in this order unless searching. */
  only?: string[];
  updatedSince?: Date;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

/** People matching a search and filters, newest first unless searching. */
export function listPeopleJson(
  db: Database,
  q: ListPeopleQuery,
): { people: PersonJson[]; total: number } {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const offset = Math.max(q.offset ?? 0, 0);
  const conds = [isNull(people.deletedAt), visiblePerson];
  if (!q.includeArchived) conds.push(isNull(people.archivedAt));
  let order: string[] | null = null;
  if (q.q?.trim()) {
    order = searchIndex(db, q.q, { kinds: ['person'], limit: 500, only: visibleSearch }).map(
      (h) => h.id,
    );
    if (!order.length) return { people: [], total: 0 };
    conds.push(inArray(people.id, order));
  }
  if (q.tag) {
    conds.push(
      sql`exists (select 1 from ${personTags} join ${tags} on ${tags.id} = ${personTags.tagId}
        where ${personTags.personId} = ${people.id} and (${tags.name} = ${q.tag} collate nocase or ${tags.id} = ${q.tag}))`,
    );
  }
  if (q.circle) {
    conds.push(
      sql`exists (select 1 from ${circles} where ${circles.id} = ${people.circleId}
        and (${circles.name} = ${q.circle} collate nocase or ${circles.id} = ${q.circle}))`,
    );
  }
  if (q.updatedSince) conds.push(sql`${people.updatedAt} >= ${q.updatedSince.getTime()}`);
  const matches = db
    .select({
      id: people.id,
      lastTouchAt: people.lastTouchAt,
      createdAt: people.createdAt,
      cadenceDays: people.cadenceDays,
      circleCadence: circles.cadenceDays,
      snoozedUntil: people.snoozedUntil,
    })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(and(...conds))
    .orderBy(desc(people.createdAt))
    .all();
  let ids = matches.map((r) => r.id);
  if (order) {
    const rank = new Map(order.map((id, i) => [id, i]));
    ids.sort((a, b) => rank.get(a)! - rank.get(b)!);
  }
  if (q.only) {
    const rank = new Map(q.only.map((id, i) => [id, i]));
    ids = ids.filter((id) => rank.has(id));
    if (!order) ids.sort((a, b) => rank.get(a)! - rank.get(b)!);
  }
  if (q.due) {
    // Work out who's due from a few columns; full details are for the page asked for.
    const wanted = new Set(q.due === 'soon' ? ['due', 'soon'] : ['due']);
    const now = new Date();
    const dueIn = new Map<string, number>();
    for (const p of matches) {
      const cadence = effectiveCadence(p.cadenceDays, p.circleCadence);
      const h = touchHealth(p.lastTouchAt ?? p.createdAt, cadence, now, p.snoozedUntil);
      if (wanted.has(h.health)) dueIn.set(p.id, h.dueInDays ?? 0);
    }
    ids = ids.filter((id) => dueIn.has(id)).sort((a, b) => dueIn.get(a)! - dueIn.get(b)!);
  }
  return { people: peopleJson(db, ids.slice(offset, offset + limit)), total: ids.length };
}

/** Someone with this email, phone or profile link, if anyone. */
export function findPersonByContact(
  db: Database,
  input: { email?: string; phone?: string; link?: string },
): string | null {
  const tries: [string, 'email' | 'phone' | 'url'][] = [];
  if (input.email) tries.push([input.email, 'email']);
  if (input.phone) tries.push([input.phone, 'phone']);
  if (input.link) tries.push([input.link, 'url']);
  for (const [value, kind] of tries) {
    if (kind === 'phone') {
      // Any way of writing it: "+44 20 7946 0958" finds "020 7946 0958".
      const key = phoneKey(value);
      const hit =
        key &&
        db
          .select({ id: contactMethods.personId, value: contactMethods.value })
          .from(contactMethods)
          .innerJoin(people, eq(people.id, contactMethods.personId))
          .where(and(isNull(people.deletedAt), eq(contactMethods.kind, 'phone')))
          .all()
          .find((r) => phoneKey(r.value) === key);
      if (hit) return hit.id;
    }
    const want = normalizeContact(kind, value);
    if (!want) continue;
    const kinds = kind === 'url' ? ['url', 'social'] : [kind];
    const hit = db
      .select({ id: contactMethods.personId })
      .from(contactMethods)
      .innerJoin(people, eq(people.id, contactMethods.personId))
      .where(
        and(
          isNull(people.deletedAt),
          visiblePerson,
          inArray(contactMethods.kind, kinds as ('url' | 'social' | 'email' | 'phone')[]),
          eq(contactMethods.normalized, want),
        ),
      )
      .get();
    if (hit) return hit.id;
  }
  return null;
}

export interface TouchJson {
  id: string;
  kind: string;
  occurredAt: string;
  body: string | null;
  people: { id: string; name: string }[];
}

export function touchesJson(
  db: Database,
  q: { personId?: string; since?: Date; ids?: string[]; limit?: number },
): TouchJson[] {
  const conds = [isNull(touches.deletedAt), visibleTouch];
  if (q.since) conds.push(sql`${touches.occurredAt} >= ${q.since.getTime()}`);
  if (q.ids) {
    if (!q.ids.length) return [];
    conds.push(inArray(touches.id, q.ids));
  }
  if (q.personId) {
    conds.push(
      sql`exists (select 1 from ${touchPeople} where ${touchPeople.touchId} = ${touches.id} and ${touchPeople.personId} = ${q.personId})`,
    );
  }
  const rows = db
    .select()
    .from(touches)
    .where(and(...conds))
    .orderBy(desc(touches.occurredAt))
    .limit(Math.min(Math.max(q.limit ?? 50, 1), 200))
    .all();
  if (!rows.length) return [];
  const who = db
    .select({
      touchId: touchPeople.touchId,
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
    })
    .from(touchPeople)
    .innerJoin(people, eq(people.id, touchPeople.personId))
    .where(
      inArray(
        touchPeople.touchId,
        rows.map((r) => r.id),
      ),
    )
    .all();
  return rows.map((t) => ({
    id: t.id,
    kind: t.kind,
    occurredAt: t.occurredAt.toISOString(),
    body: t.body,
    people: who.filter((w) => w.touchId === t.id).map((w) => ({ id: w.id, name: fullName(w) })),
  }));
}

export interface NoteJson {
  id: string;
  body: string;
  personId: string | null;
  pinned: boolean;
  createdAt: string;
}

export function notesJson(
  db: Database,
  q: { personId?: string; ids?: string[]; limit?: number },
): NoteJson[] {
  const conds = [isNull(notes.deletedAt), visibleNote];
  if (q.personId) conds.push(eq(notes.personId, q.personId));
  if (q.ids) {
    if (!q.ids.length) return [];
    conds.push(inArray(notes.id, q.ids));
  }
  return db
    .select()
    .from(notes)
    .where(and(...conds))
    .orderBy(desc(notes.createdAt))
    .limit(Math.min(Math.max(q.limit ?? 50, 1), 200))
    .all()
    .map((n) => ({
      id: n.id,
      body: n.body,
      personId: n.personId,
      pinned: !!n.pinnedAt,
      createdAt: n.createdAt.toISOString(),
    }));
}

export interface ReminderJson {
  id: string;
  title: string;
  dueOn: string;
  repeat: string;
  done: boolean;
  person: { id: string; name: string } | null;
}

export function remindersJson(
  db: Database,
  q: { personId?: string; ids?: string[]; open?: boolean; dueBy?: string; limit?: number },
): ReminderJson[] {
  const conds = [isNull(reminders.deletedAt), visibleReminder];
  if (q.open !== false && !q.ids) conds.push(isNull(reminders.doneAt));
  if (q.personId) conds.push(eq(reminders.personId, q.personId));
  if (q.dueBy) conds.push(sql`${reminders.dueOn} <= ${q.dueBy}`);
  if (q.ids) {
    if (!q.ids.length) return [];
    conds.push(inArray(reminders.id, q.ids));
  }
  return db
    .select({ r: reminders, p: people })
    .from(reminders)
    .leftJoin(people, eq(people.id, reminders.personId))
    .where(and(...conds))
    .orderBy(asc(reminders.dueOn))
    .limit(Math.min(Math.max(q.limit ?? 100, 1), 500))
    .all()
    .filter(({ p }) => !p?.deletedAt)
    .map(({ r, p }) => ({
      id: r.id,
      title: r.title,
      dueOn: r.dueOn,
      repeat: r.repeat,
      done: !!r.doneAt,
      person: p ? { id: p.id, name: fullName(p) } : null,
    }));
}

export function openTalkingPoints(db: Database, personId: string) {
  return db
    .select({ id: talkingPoints.id, body: talkingPoints.body })
    .from(talkingPoints)
    .where(and(eq(talkingPoints.personId, personId), isNull(talkingPoints.doneAt)))
    .orderBy(asc(talkingPoints.createdAt))
    .all();
}

/** The custom fields there are, for `fields` on a person. */
export function fieldsJson(db: Database) {
  return listFields(db).map((f) => ({
    id: f.id,
    name: f.name,
    kind: f.kind,
    ...(f.kind === 'choice' ? { options: f.options } : {}),
  }));
}

export function tagsJson(db: Database) {
  return db
    .select({
      id: tags.id,
      name: tags.name,
      people: sql<number>`(select count(*) from person_tags pt join people p on p.id = pt.person_id
        where pt.tag_id = "tags"."id" and p.private = 0)`,
    })
    .from(tags)
    .orderBy(sql`${tags.name} collate nocase`)
    .all();
}

export function circlesJson(db: Database) {
  return db
    .select({ id: circles.id, name: circles.name, cadenceDays: circles.cadenceDays })
    .from(circles)
    .orderBy(asc(circles.sort))
    .all();
}

/** A circle by id or name (any case). */
export function findCircle(db: Database, idOrName: string): string | null {
  const v = idOrName.trim();
  if (!v) return null;
  return (
    db
      .select({ id: circles.id })
      .from(circles)
      .where(sql`${circles.id} = ${v} or ${circles.name} = ${v} collate nocase`)
      .get()?.id ?? null
  );
}

export function tagName(db: Database, id: string): string | null {
  return db.select({ name: tags.name }).from(tags).where(eq(tags.id, id)).get()?.name ?? null;
}
