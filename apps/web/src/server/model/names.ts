import { createHash } from 'node:crypto';
import type { Database } from '@crm/db';

/**
 * The list ⌘K keeps on each device, so names come up as you type without
 * asking the server: id, name, nickname, where they work and how close they
 * are, plus companies. Nothing else about anyone is in it. See lib/name-index.ts
 * for the browser's side.
 */
export interface NameList {
  /** [id, full name, nickname or 0, index into `companies` or -1, rank] */
  people: [string, string, string | 0, number, number][];
  /** [id, name] */
  companies: [string, string][];
}

export function nameList(db: Database): NameList {
  const c = db.$client;
  const companies = c
    .prepare(
      `select id, name from companies where deleted_at is null and archived_at is null
        order by name collate nocase, id`,
    )
    .raw()
    .all() as [string, string][];
  const companyAt = new Map(companies.map(([id], i) => [id, i]));
  const works = new Map<string, number>();
  for (const [person, company] of c
    .prepare(
      `select person_id, company_id from positions where ended_on is null
        order by started_on, created_at`,
    )
    .raw()
    .all() as [string, string][]) {
    const at = companyAt.get(company);
    if (at !== undefined) works.set(person, at);
  }
  const people = (
    c
      .prepare(
        // Starred people first, then by circle: with two Sarahs, the closer one.
        `select p.id, trim(p.first_name || ' ' || coalesce(p.last_name, '')), p.nickname,
                case when p.starred then 0 else 1 + coalesce(ci.sort, 98) end
           from people p left join circles ci on ci.id = p.circle_id
          where p.deleted_at is null and p.archived_at is null
          order by p.first_name collate nocase, p.last_name collate nocase, p.id`,
      )
      .raw()
      .all() as [string, string, string | null, number][]
  ).map(([id, name, nick, rank]): NameList['people'][number] => [
    id,
    name,
    nick?.trim() || 0,
    works.get(id) ?? -1,
    rank,
  ]);
  return { people, companies };
}

/** The list as JSON, and a short version that changes when anything in it does. */
export function nameListJson(db: Database): { version: string; json: string } {
  const json = JSON.stringify(nameList(db));
  return { version: createHash('sha256').update(json).digest('base64url').slice(0, 16), json };
}
