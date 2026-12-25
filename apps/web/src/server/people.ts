import 'server-only';
import {
  and,
  asc,
  circles,
  companies,
  contactMethods,
  desc,
  eq,
  importantDates,
  inArray,
  isNotNull,
  isNull,
  noteMentions,
  notes,
  or,
  people,
  personTags,
  positions,
  relationships,
  reminders,
  searchIndex,
  sql,
  tags,
  talkingPoints,
  touchPeople,
  touches,
  type Person,
} from '@crm/db';
import {
  effectiveCadence,
  fullName,
  inverseRelationship,
  nextOccurrence,
  todayIn,
  touchHealth,
  type RelationshipKind,
} from '@crm/core';
import { parseRules, type PeopleRules } from '@/lib/people-rules';
import type { PeopleQuery } from '@/lib/people-query';
import { db } from './db';
import { rulesCondition } from './model/people-rules';

/** The bits of a person every list row and link needs. */
export interface PersonCard {
  id: string;
  name: string;
  firstName: string;
  lastName: string | null;
  nickname: string | null;
  summary: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  circle: { id: string; name: string; color: string } | null;
  title: string | null;
  company: { id: string; name: string } | null;
  lastTouchAt: Date | null;
  health: ReturnType<typeof touchHealth>['health'];
  starred: boolean;
}

export interface PeopleFilter {
  q?: string;
  circleId?: string;
  tagId?: string;
  city?: string;
  companyId?: string;
  archived?: boolean;
  starred?: boolean;
  /** `due` = overdue; `soon` = due soon or overdue. */
  health?: 'due' | 'soon';
  /** `never` = no touches logged yet. */
  touched?: 'never';
  /** Added within this many days. */
  addedWithinDays?: number;
  /** And/or rules, on top of the rest. */
  rules?: PeopleRules | null;
  sort?: 'name' | 'recent' | 'due' | 'added';
  limit?: number;
}

/** The filter a /people address (or a smart list) stands for. */
export function filterFromQuery(q: PeopleQuery): PeopleFilter {
  return {
    q: q.q,
    circleId: q.circle,
    tagId: q.tag,
    city: q.city,
    companyId: q.company,
    archived: q.archived === '1',
    starred: q.starred === '1',
    health: q.health === 'due' || q.health === 'soon' ? q.health : undefined,
    touched: q.touched === 'never' ? 'never' : undefined,
    addedWithinDays: q.added ? Number.parseInt(q.added, 10) || undefined : undefined,
    rules: parseRules(q.rules),
    sort: (['recent', 'due', 'added'] as const).find((s) => s === q.sort),
  };
}

/** People for the list screen: search, filter by circle, tag, city or company. */
export function listPeople(filter: PeopleFilter = {}): PersonCard[] {
  return pagePeople(filter, { offset: 0, limit: filter.limit ?? 500 }).people;
}

/**
 * One page of the People list, and how many match in all. Filtering and
 * sorting happen over every match (a light query: ids and the few columns
 * health needs), so "overdue" or "sort by due" is right across everyone, not
 * just the first page; only the page's rows are then loaded in full.
 */
export function pagePeople(
  filter: PeopleFilter,
  page: { offset: number; limit: number },
): { people: PersonCard[]; total: number } {
  const conds = [isNull(people.deletedAt)];
  conds.push(filter.archived ? isNotNull(people.archivedAt) : isNull(people.archivedAt));

  let ids: string[] | null = null;
  if (filter.q?.trim()) {
    ids = searchIndex(db(), filter.q, { kinds: ['person'], limit: 500 }).map((h) => h.id);
    if (ids.length === 0) return { people: [], total: 0 };
    conds.push(inArray(people.id, ids));
  }
  if (filter.circleId) {
    conds.push(
      filter.circleId === 'none' ? isNull(people.circleId) : eq(people.circleId, filter.circleId),
    );
  }
  if (filter.starred) conds.push(eq(people.starred, true));
  if (filter.touched === 'never') conds.push(isNull(people.lastTouchAt));
  if (filter.addedWithinDays && filter.addedWithinDays > 0) {
    conds.push(sql`${people.createdAt} >= ${Date.now() - filter.addedWithinDays * 86_400_000}`);
  }
  if (filter.city) conds.push(sql`${people.city} = ${filter.city} collate nocase`);
  if (filter.tagId) {
    conds.push(
      sql`exists (select 1 from ${personTags} where ${personTags.personId} = ${people.id} and ${personTags.tagId} = ${filter.tagId})`,
    );
  }
  if (filter.companyId) {
    conds.push(
      sql`exists (select 1 from ${positions} where ${positions.personId} = ${people.id} and ${positions.companyId} = ${filter.companyId})`,
    );
  }

  if (filter.rules) conds.push(rulesCondition(db(), filter.rules, new Date(), todayIn()));

  const light = db()
    .select({
      id: people.id,
      lastTouchAt: people.lastTouchAt,
      createdAt: people.createdAt,
      cadenceDays: people.cadenceDays,
      snoozedUntil: people.snoozedUntil,
      circleCadence: circles.cadenceDays,
    })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(and(...conds))
    .orderBy(
      filter.sort === 'recent'
        ? sql`${people.lastTouchAt} desc nulls last`
        : filter.sort === 'added'
          ? desc(people.createdAt)
          : sql`${people.firstName} collate nocase, ${people.lastName} collate nocase`,
    )
    .all();

  const now = new Date();
  let list = light.map((r) => ({
    id: r.id,
    health: touchHealth(
      r.lastTouchAt ?? r.createdAt,
      effectiveCadence(r.cadenceDays, r.circleCadence),
      now,
      r.snoozedUntil,
    ).health,
  }));
  if (filter.health) {
    const keep = filter.health === 'due' ? ['due'] : ['due', 'soon'];
    list = list.filter((c) => keep.includes(c.health));
  }
  if (ids && !filter.sort) {
    // Keep search relevance order.
    const rank = new Map(ids.map((id, i) => [id, i]));
    list.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  }
  if (filter.sort === 'due') {
    const order = { due: 0, soon: 1, ok: 2, none: 3 } as const;
    list.sort((a, b) => order[a.health] - order[b.health]);
  }

  const pageIds = list.slice(page.offset, page.offset + page.limit).map((r) => r.id);
  if (pageIds.length === 0) return { people: [], total: list.length };
  const rows = db()
    .select({ person: people, circle: circles })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(inArray(people.id, pageIds))
    .all();
  const byId = new Map(toCards(rows).map((c) => [c.id, c]));
  return {
    people: pageIds.flatMap((id) => byId.get(id) ?? []),
    total: list.length,
  };
}

function toCards(rows: { person: Person; circle: typeof circles.$inferSelect | null }[]) {
  const ids = rows.map((r) => r.person.id);
  const current = currentPositions(ids);
  const now = new Date();
  return rows.map(({ person: p, circle }): PersonCard => {
    const pos = current.get(p.id);
    return {
      id: p.id,
      name: fullName(p),
      firstName: p.firstName,
      lastName: p.lastName,
      nickname: p.nickname,
      summary: p.summary,
      city: p.city,
      region: p.region,
      country: p.country,
      circle: circle ? { id: circle.id, name: circle.name, color: circle.color } : null,
      title: pos?.title ?? null,
      company: pos ? { id: pos.companyId, name: pos.companyName } : null,
      lastTouchAt: p.lastTouchAt,
      starred: p.starred,
      // Someone just added isn't overdue: count from when they were added.
      health: touchHealth(
        p.lastTouchAt ?? p.createdAt,
        effectiveCadence(p.cadenceDays, circle?.cadenceDays),
        now,
        p.snoozedUntil,
      ).health,
    };
  });
}

/** Each person's current (or most recent) position. */
function currentPositions(personIds: string[]) {
  const out = new Map<string, { title: string | null; companyId: string; companyName: string }>();
  if (personIds.length === 0) return out;
  const rows = db()
    .select({
      personId: positions.personId,
      title: positions.title,
      endedOn: positions.endedOn,
      companyId: companies.id,
      companyName: companies.name,
    })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(inArray(positions.personId, personIds))
    .orderBy(
      sql`${positions.endedOn} is not null`,
      desc(positions.startedOn),
      desc(positions.createdAt),
    )
    .all();
  for (const r of rows) {
    if (!out.has(r.personId)) out.set(r.personId, r);
  }
  return out;
}

/** Cities people live in, most people first: "who do I know in Austin?" */
export function cityCounts(limit = 30): { city: string; count: number }[] {
  return db()
    .select({ city: sql<string>`min(${people.city})`, count: sql<number>`count(*)` })
    .from(people)
    .where(and(isNull(people.deletedAt), isNull(people.archivedAt), isNotNull(people.city)))
    .groupBy(sql`${people.city} collate nocase`)
    .orderBy(sql`count(*) desc`, sql`min(${people.city})`)
    .limit(limit)
    .all();
}

export function allCircles() {
  return db().select().from(circles).orderBy(asc(circles.sort)).all();
}

export function allTags() {
  return db()
    .select()
    .from(tags)
    .orderBy(sql`${tags.name} collate nocase`)
    .all();
}

// ─── The person page ──────────────────────────────────────────────────────────

export type TimelineItem =
  | {
      type: 'note';
      at: Date;
      id: string;
      body: string;
      pinned: boolean;
      /** Set when the note is about someone else and only mentions this person. */
      about: { id: string; name: string; kind: 'person' | 'company' } | null;
    }
  | {
      type: 'touch';
      at: Date;
      id: string;
      kind: string;
      body: string | null;
      with: { id: string; name: string }[];
    };

export function getPerson(id: string) {
  const row = db()
    .select({ person: people, circle: circles })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(eq(people.id, id))
    .get();
  if (!row) return null;
  const p = row.person;

  const introducedBy = p.introducedById ? nameOf(p.introducedById) : null;
  const introduced = db()
    .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
    .from(people)
    .where(and(eq(people.introducedById, id), isNull(people.deletedAt)))
    .all()
    .map((r) => ({ id: r.id, name: fullName(r) }));

  const contacts = db()
    .select()
    .from(contactMethods)
    .where(eq(contactMethods.personId, id))
    .orderBy(
      desc(contactMethods.isPrimary),
      asc(contactMethods.sort),
      asc(contactMethods.createdAt),
    )
    .all();

  const jobs = db()
    .select({ position: positions, company: companies })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(eq(positions.personId, id))
    .orderBy(
      sql`${positions.endedOn} is not null`,
      desc(positions.startedOn),
      desc(positions.createdAt),
    )
    .all();

  const personTagRows = db()
    .select({ id: tags.id, name: tags.name, color: tags.color })
    .from(personTags)
    .innerJoin(tags, eq(tags.id, personTags.tagId))
    .where(eq(personTags.personId, id))
    .orderBy(sql`${tags.name} collate nocase`)
    .all();

  const today = todayIn();
  const dates = db()
    .select()
    .from(importantDates)
    .where(eq(importantDates.personId, id))
    .all()
    .map((d) => ({ ...d, next: nextOccurrence(d.month, d.day, today) }))
    .sort((a, b) => a.next.daysAway - b.next.daysAway);

  const rels = relationshipsOf(id);

  const points = db()
    .select()
    .from(talkingPoints)
    .where(and(eq(talkingPoints.personId, id), isNull(talkingPoints.doneAt)))
    .orderBy(asc(talkingPoints.createdAt))
    .all();

  const openReminders = db()
    .select()
    .from(reminders)
    .where(and(eq(reminders.personId, id), isNull(reminders.doneAt), isNull(reminders.deletedAt)))
    .orderBy(asc(reminders.dueOn))
    .all();

  const cadence = effectiveCadence(p.cadenceDays, row.circle?.cadenceDays);
  return {
    person: p,
    name: fullName(p),
    circle: row.circle,
    cadence,
    health: touchHealth(p.lastTouchAt ?? p.createdAt, cadence, new Date(), p.snoozedUntil),
    introducedBy,
    introduced,
    contacts,
    jobs,
    tags: personTagRows,
    dates,
    relationships: rels,
    talkingPoints: points,
    reminders: openReminders,
    pinned: pinnedNotes({ personId: id }),
    timeline: personTimeline(id),
  };
}

function nameOf(id: string) {
  const r = db()
    .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
    .from(people)
    .where(eq(people.id, id))
    .get();
  return r ? { id: r.id, name: fullName(r) } : null;
}

/** Relationships read from this person's side, whichever side they were saved from. */
export function relationshipsOf(id: string) {
  const rows = db()
    .select()
    .from(relationships)
    .where(or(eq(relationships.personId, id), eq(relationships.relatedPersonId, id)))
    .all();
  const otherIds = rows
    .map((r) => (r.personId === id ? r.relatedPersonId : r.personId))
    .filter((x): x is string => !!x);
  const names = new Map(
    otherIds.length
      ? db()
          .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
          .from(people)
          .where(inArray(people.id, otherIds))
          .all()
          .map((r) => [r.id, fullName(r)])
      : [],
  );
  return rows.map((r) => {
    const forward = r.personId === id;
    const otherId = forward ? r.relatedPersonId : r.personId;
    return {
      id: r.id,
      kind: (forward ? r.kind : inverseRelationship(r.kind)) as RelationshipKind,
      label: r.label,
      other: otherId
        ? { id: otherId, name: names.get(otherId) ?? 'Unknown' }
        : { id: null, name: r.relatedName ?? '' },
    };
  });
}

export function pinnedNotes(where: { personId?: string; companyId?: string }) {
  return db()
    .select()
    .from(notes)
    .where(
      and(
        isNull(notes.deletedAt),
        isNotNull(notes.pinnedAt),
        where.personId ? eq(notes.personId, where.personId) : eq(notes.companyId, where.companyId!),
      ),
    )
    .orderBy(desc(notes.pinnedAt))
    .all();
}

/**
 * Everything that happened with someone, newest first: notes about them,
 * notes that mention them, and touches they were part of.
 */
export function personTimeline(id: string, limit = 200): TimelineItem[] {
  const mentioned = db()
    .select({ noteId: noteMentions.noteId })
    .from(noteMentions)
    .where(eq(noteMentions.personId, id));
  const noteRows = db()
    .select({
      note: notes,
      aboutPerson: { id: people.id, firstName: people.firstName, lastName: people.lastName },
      aboutCompany: { id: companies.id, name: companies.name },
    })
    .from(notes)
    .leftJoin(people, eq(people.id, notes.personId))
    .leftJoin(companies, eq(companies.id, notes.companyId))
    .where(
      and(
        isNull(notes.deletedAt),
        // Notes pinned on this page show above the timeline instead.
        sql`(${notes.pinnedAt} is null or ${notes.personId} is not ${id})`,
        or(eq(notes.personId, id), inArray(notes.id, mentioned)),
      ),
    )
    .orderBy(desc(notes.createdAt))
    .limit(limit)
    .all();

  const items: TimelineItem[] = noteRows.map(({ note, aboutPerson, aboutCompany }) => ({
    type: 'note',
    at: note.createdAt,
    id: note.id,
    body: note.body,
    pinned: false,
    about:
      note.personId === id
        ? null
        : aboutPerson?.id
          ? { id: aboutPerson.id, name: fullName(aboutPerson), kind: 'person' }
          : aboutCompany?.id
            ? { id: aboutCompany.id, name: aboutCompany.name, kind: 'company' }
            : null,
  }));

  const touchRows = db()
    .select()
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(and(eq(touchPeople.personId, id), isNull(touches.deletedAt)))
    .orderBy(desc(touches.occurredAt))
    .limit(limit)
    .all()
    .map((r) => r.touches);
  const others = touchParticipants(touchRows.map((t) => t.id));
  for (const t of touchRows) {
    items.push({
      type: 'touch',
      at: t.occurredAt,
      id: t.id,
      kind: t.kind,
      body: t.body,
      with: (others.get(t.id) ?? []).filter((p) => p.id !== id),
    });
  }
  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}

function touchParticipants(touchIds: string[]) {
  const out = new Map<string, { id: string; name: string }[]>();
  if (touchIds.length === 0) return out;
  const rows = db()
    .select({
      touchId: touchPeople.touchId,
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
    })
    .from(touchPeople)
    .innerJoin(people, eq(people.id, touchPeople.personId))
    .where(inArray(touchPeople.touchId, touchIds))
    .all();
  for (const r of rows) {
    const list = out.get(r.touchId) ?? [];
    list.push({ id: r.id, name: fullName(r) });
    out.set(r.touchId, list);
  }
  return out;
}

/** People for pickers (introduced by, relationships, mentions). */
export function companyOptions() {
  return db()
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(isNull(companies.deletedAt))
    .orderBy(sql`${companies.name} collate nocase`)
    .all();
}
