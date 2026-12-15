import 'server-only';
import {
  and,
  companies,
  companyTags,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  noteMentions,
  notes,
  or,
  people,
  positions,
  searchIndex,
  sql,
  tags,
} from '@crm/db';
import { fullName } from '@crm/core';
import { db } from './db';
import { pinnedNotes, type TimelineItem } from './people';

export interface CompanyCard {
  id: string;
  name: string;
  domain: string | null;
  summary: string | null;
  city: string | null;
  peopleCount: number;
}

export function listCompanies(filter: { q?: string; archived?: boolean } = {}): CompanyCard[] {
  const conds = [
    isNull(companies.deletedAt),
    filter.archived ? isNotNull(companies.archivedAt) : isNull(companies.archivedAt),
  ];
  let ids: string[] | null = null;
  if (filter.q?.trim()) {
    ids = searchIndex(db(), filter.q, { kinds: ['company'], limit: 200 }).map((h) => h.id);
    if (ids.length === 0) return [];
    conds.push(inArray(companies.id, ids));
  }
  const rows = db()
    .select({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      summary: companies.summary,
      city: companies.city,
      // Spelled out: in a one-table select Drizzle leaves column names unqualified.
      peopleCount: sql<number>`(select count(distinct po.person_id) from positions po
        join people pe on pe.id = po.person_id and pe.deleted_at is null
        where po.company_id = "companies"."id")`,
    })
    .from(companies)
    .where(and(...conds))
    .orderBy(sql`${companies.name} collate nocase`)
    .all();
  if (ids) {
    const rank = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  }
  return rows;
}

export function getCompany(id: string) {
  const company = db().select().from(companies).where(eq(companies.id, id)).get();
  if (!company) return null;

  const staff = db()
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      title: positions.title,
      startedOn: positions.startedOn,
      endedOn: positions.endedOn,
    })
    .from(positions)
    .innerJoin(people, eq(people.id, positions.personId))
    .where(and(eq(positions.companyId, id), isNull(people.deletedAt)))
    .orderBy(sql`${people.firstName} collate nocase`)
    .all()
    .map((r) => ({ ...r, name: fullName(r) }));

  const companyTagRows = db()
    .select({ id: tags.id, name: tags.name, color: tags.color })
    .from(companyTags)
    .innerJoin(tags, eq(tags.id, companyTags.tagId))
    .where(eq(companyTags.companyId, id))
    .all();

  const mentioned = db()
    .select({ noteId: noteMentions.noteId })
    .from(noteMentions)
    .where(eq(noteMentions.companyId, id));
  const timeline: TimelineItem[] = db()
    .select({
      note: notes,
      aboutPerson: { id: people.id, firstName: people.firstName, lastName: people.lastName },
    })
    .from(notes)
    .leftJoin(people, eq(people.id, notes.personId))
    .where(
      and(
        isNull(notes.deletedAt),
        sql`(${notes.pinnedAt} is null or ${notes.companyId} is not ${id})`,
        or(eq(notes.companyId, id), inArray(notes.id, mentioned)),
      ),
    )
    .orderBy(desc(notes.createdAt))
    .limit(200)
    .all()
    .map(({ note, aboutPerson }) => ({
      type: 'note' as const,
      at: note.createdAt,
      id: note.id,
      body: note.body,
      pinned: false,
      about:
        note.companyId === id || !aboutPerson?.id
          ? null
          : { id: aboutPerson.id, name: fullName(aboutPerson), kind: 'person' as const },
    }));

  return {
    company,
    current: staff.filter((s) => !s.endedOn),
    past: staff.filter((s) => s.endedOn),
    tags: companyTagRows,
    pinned: pinnedNotes({ companyId: id }),
    timeline,
  };
}
