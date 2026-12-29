/**
 * Find people by several things at once: jobs, places, companies, words in
 * their notes, how long since you were in touch. Behind the `search_people`
 * tool, so Claude can answer "founders in Austin I haven't seen in 3 months"
 * with people who are really in the CRM.
 */
import { searchIndex, type Database } from '@crm/db';
import { isVisibleNote, visibleSearch } from '../platform/private';

export interface PeopleFilter {
  /** Any of these words in their name, notes or anything else written about them. */
  keywords: string[];
  /** Any of these in their job title, summary or tags ("founder", "designer"). */
  roles: string[];
  /** Any of these as their city, region or country. */
  places: string[];
  /** Works (now) at any of these. */
  companies: string[];
  tags: string[];
  circles: string[];
  starred: boolean | null;
  /** Last in touch more than this many days ago (or never). */
  notInTouchForDays: number | null;
  /** Last in touch within this many days. */
  inTouchWithinDays: number | null;
  neverInTouch: boolean | null;
  sort: 'name' | 'recent' | 'longest_ago';
}

interface Candidate {
  id: string;
  name: string;
  summary: string;
  city: string;
  region: string;
  country: string;
  circle: string;
  starred: boolean;
  lastTouchAt: number | null;
  titles: string[];
  companies: string[];
  tags: string[];
}

const lc = (s: unknown) => (typeof s === 'string' ? s.toLowerCase() : '');

function candidates(db: Database): Candidate[] {
  const rows = db.$client
    .prepare(
      `select p.id, p.first_name, p.last_name, p.nickname, p.summary, p.city, p.region,
              p.country, p.starred, p.last_touch_at, c.name as circle
         from people p left join circles c on c.id = p.circle_id
        where p.deleted_at is null and p.archived_at is null`,
    )
    .all() as Record<string, unknown>[];
  const jobs = db.$client
    .prepare(
      `select pos.person_id, pos.title, co.name as company
         from positions pos join companies co on co.id = pos.company_id
        where pos.ended_on is null`,
    )
    .all() as { person_id: string; title: string | null; company: string }[];
  const tags = db.$client
    .prepare(`select pt.person_id, t.name from person_tags pt join tags t on t.id = pt.tag_id`)
    .all() as { person_id: string; name: string }[];
  const byPerson = new Map<string, Candidate>();
  for (const r of rows) {
    byPerson.set(r.id as string, {
      id: r.id as string,
      name: lc([r.first_name, r.last_name, r.nickname].filter(Boolean).join(' ')),
      summary: lc(r.summary),
      city: lc(r.city),
      region: lc(r.region),
      country: lc(r.country),
      circle: lc(r.circle),
      starred: !!r.starred,
      lastTouchAt: (r.last_touch_at as number | null) ?? null,
      titles: [],
      companies: [],
      tags: [],
    });
  }
  for (const j of jobs) {
    const c = byPerson.get(j.person_id);
    if (!c) continue;
    if (j.title) c.titles.push(lc(j.title));
    c.companies.push(lc(j.company));
  }
  for (const t of tags) byPerson.get(t.person_id)?.tags.push(lc(t.name));
  return [...byPerson.values()];
}

/**
 * People ids matching every filled-in part of the filter, in the asked-for
 * order. Claude asks this, so a note involving someone private matches nobody.
 */
export function filterPeople(db: Database, f: PeopleFilter, now = Date.now()): string[] {
  let list = candidates(db);
  const any = (needles: string[], hay: (c: Candidate) => string[]) => {
    const ns = needles.map(lc).filter(Boolean);
    if (!ns.length) return;
    list = list.filter((c) => hay(c).some((h) => h && ns.some((n) => h.includes(n))));
  };
  const exactish = (needles: string[], hay: (c: Candidate) => string[]) => {
    const ns = needles.map(lc).filter(Boolean);
    if (!ns.length) return;
    // Short names ("NY", "UK") must match whole; longer ones may be part of the field.
    list = list.filter((c) =>
      hay(c).some((h) => h && ns.some((n) => h === n || (n.length >= 4 && h.includes(n)))),
    );
  };

  any(f.roles, (c) => [...c.titles, c.summary, ...c.tags]);
  exactish(f.places, (c) => [c.city, c.region, c.country]);
  exactish(f.companies, (c) => c.companies);
  exactish(f.tags, (c) => c.tags);
  exactish(f.circles, (c) => [c.circle]);
  if (f.starred !== null) list = list.filter((c) => c.starred === f.starred);

  const day = 86_400_000;
  if (f.neverInTouch) list = list.filter((c) => c.lastTouchAt === null);
  if (f.notInTouchForDays) {
    const before = now - f.notInTouchForDays * day;
    list = list.filter((c) => c.lastTouchAt === null || c.lastTouchAt < before);
  }
  if (f.inTouchWithinDays) {
    const after = now - f.inTouchWithinDays * day;
    list = list.filter((c) => c.lastTouchAt !== null && c.lastTouchAt >= after);
  }

  if (f.keywords.length) {
    const hits = new Set<string>();
    for (const word of f.keywords) {
      for (const h of searchIndex(db, word, {
        kinds: ['person', 'note'],
        limit: 500,
        exact: true,
        only: visibleSearch,
      })) {
        if (h.kind === 'person') hits.add(h.id);
        else if (h.parentId) hits.add(h.parentId);
      }
      // Mentions count too: a note about a dinner that mentions them.
      const mentioned = db.$client
        .prepare(
          `select m.person_id, n.id as note_id from note_mentions m join notes n on n.id = m.note_id
            where n.deleted_at is null and m.person_id is not null and n.body like ? escape '\\'`,
        )
        .all(`%${word.replace(/[\\%_]/g, (x) => `\\${x}`)}%`) as {
        person_id: string;
        note_id: string;
      }[];
      for (const m of mentioned) if (isVisibleNote(db, m.note_id)) hits.add(m.person_id);
    }
    list = list.filter((c) => hits.has(c.id));
  }

  if (f.sort === 'recent') {
    list.sort((a, b) => (b.lastTouchAt ?? 0) - (a.lastTouchAt ?? 0));
  } else if (f.sort === 'longest_ago') {
    list.sort((a, b) => (a.lastTouchAt ?? 0) - (b.lastTouchAt ?? 0));
  } else {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }
  return list.map((c) => c.id);
}
