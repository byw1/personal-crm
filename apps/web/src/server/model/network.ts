/**
 * Reads for the Network screens: warm intros, the graph, places and travel,
 * gatherings and occasions. Like Insights, everything starts from a few
 * narrow queries over the whole CRM (people, who was at which touch,
 * relationships, jobs, tags) and the rest runs in memory. About 150 ms for
 * 5,000 people and 40,000 touches; nothing here writes.
 */
import {
  and,
  circles,
  companies,
  contactMethods,
  eq,
  getSetting,
  importantDates,
  inArray,
  isNull,
  notes,
  noteMentions,
  people,
  personTags,
  positions,
  relationships,
  sql,
  tags,
  talkingPoints,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import {
  distanceKm,
  effectiveCadence,
  fullName,
  giftIdeas,
  initials,
  lookupCity,
  milestone,
  normalizePlace,
  pairKey,
  pickGathering,
  placeKey,
  tieStrength,
  touchHealth,
  ageOn,
  type DetectedTrip,
  type GatherCandidate,
  type GatherPick,
  type GiftIdea,
  type PairLink,
  type TouchHealth,
} from '@crm/core/shared';
import { upcomingDates, type UpcomingDate } from './today';

const DAY = 864e5;
/** A touch with more people than this is an event, not a friendship. */
const MAX_TOGETHER = 12;
/** Companies with more people than this don't link everyone to everyone. */
const MAX_COLLEAGUES = 40;

// ─── The base read ────────────────────────────────────────────────────────────

export interface NetPerson {
  id: string;
  name: string;
  firstName: string;
  initials: string;
  city: string | null;
  region: string | null;
  country: string | null;
  placeKey: string;
  lat: number | null;
  lon: number | null;
  circle: { id: string; name: string; color: string } | null;
  cadence: number | null;
  lastTouchAt: Date | null;
  snoozedUntil: Date | null;
  createdAt: Date;
  starred: boolean;
  introducedById: string | null;
  touchesLastYear: number;
  tie: number;
  health: TouchHealth;
  dueInDays: number | null;
}

export type LinkKind = 'relationship' | 'together' | 'introduced' | 'work';

export interface Link extends PairLink {
  kinds: LinkKind[];
  /** Reads after "I think you …": "are friends", "worked together at Figma". */
  phrase: string;
}

export interface Job {
  companyId: string;
  company: string;
  title: string | null;
  current: boolean;
}

export interface NetworkBase {
  now: Date;
  people: Map<string, NetPerson>;
  /** id → (other id → link). Symmetric. */
  adj: Map<string, Map<string, Link>>;
  jobs: Map<string, Job[]>;
  tags: Map<string, string[]>;
}

const REL_LABEL: Record<string, { label: string; phrase: string; strength: number }> = {
  partner: { label: 'partners', phrase: 'are partners', strength: 1 },
  spouse: { label: 'married', phrase: 'are married', strength: 1 },
  child: { label: 'family', phrase: 'are family', strength: 1 },
  parent: { label: 'family', phrase: 'are family', strength: 1 },
  sibling: { label: 'family', phrase: 'are family', strength: 1 },
  friend: { label: 'friends', phrase: 'are friends', strength: 0.9 },
  colleague: { label: 'colleagues', phrase: 'work together', strength: 0.7 },
  other: { label: 'know each other', phrase: 'know each other', strength: 0.6 },
};

function addLink(
  adj: NetworkBase['adj'],
  a: string,
  b: string,
  kind: LinkKind,
  strength: number,
  label: string,
  phrase: string,
) {
  if (a === b) return;
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    let m = adj.get(x);
    if (!m) adj.set(x, (m = new Map()));
    const cur = m.get(y);
    if (!cur) {
      m.set(y, { strength, label, phrase, kinds: [kind] });
      continue;
    }
    if (!cur.kinds.includes(kind)) cur.kinds.push(kind);
    if (strength > cur.strength) {
      m.set(y, {
        strength: Math.min(1, strength + 0.1),
        label,
        phrase,
        kinds: cur.kinds,
      });
    } else cur.strength = Math.min(1, cur.strength + 0.1);
  }
}

/** Everything the network screens start from, in a handful of queries. */
export function loadNetwork(db: Database, now = new Date()): NetworkBase {
  const rows = db
    .select({
      // Only what the network needs: whole rows take twice as long for everyone.
      p: {
        id: people.id,
        firstName: people.firstName,
        lastName: people.lastName,
        nickname: people.nickname,
        city: people.city,
        region: people.region,
        country: people.country,
        latitude: people.latitude,
        longitude: people.longitude,
        cadenceDays: people.cadenceDays,
        lastTouchAt: people.lastTouchAt,
        snoozedUntil: people.snoozedUntil,
        createdAt: people.createdAt,
        starred: people.starred,
        introducedById: people.introducedById,
      },
      c: {
        id: circles.id,
        name: circles.name,
        color: circles.color,
        cadenceDays: circles.cadenceDays,
      },
    })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(and(isNull(people.deletedAt), isNull(people.archivedAt)))
    .all();

  // Who was at which touch, oldest first, as plain rows.
  const touchRows = db
    .select({
      id: touches.id,
      at: sql<number>`touches.occurred_at`,
      personId: touchPeople.personId,
    })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(isNull(touches.deletedAt))
    .orderBy(touches.id)
    .values() as unknown as [string, number, string][];

  const yearAgo = now.getTime() - 365 * DAY;
  const lastYear = new Map<string, number>();
  const groups: string[][] = [];
  let curId: string | null = null;
  let cur: string[] = [];
  for (const [id, at, personId] of touchRows) {
    if (at >= yearAgo) lastYear.set(personId, (lastYear.get(personId) ?? 0) + 1);
    if (id !== curId) {
      if (cur.length > 1) groups.push(cur);
      curId = id;
      cur = [];
    }
    cur.push(personId);
  }
  if (cur.length > 1) groups.push(cur);

  const map = new Map<string, NetPerson>();
  for (const { p, c } of rows) {
    const cadence = effectiveCadence(p.cadenceDays, c?.cadenceDays);
    const h = touchHealth(p.lastTouchAt ?? p.createdAt, cadence, now, p.snoozedUntil);
    const touchesLastYear = lastYear.get(p.id) ?? 0;
    map.set(p.id, {
      id: p.id,
      name: fullName(p),
      firstName: p.nickname || p.firstName,
      initials: initials(p),
      city: p.city,
      region: p.region,
      country: p.country,
      placeKey: placeKey(p.city),
      lat: p.latitude,
      lon: p.longitude,
      circle: c ? { id: c.id, name: c.name, color: c.color } : null,
      cadence,
      lastTouchAt: p.lastTouchAt,
      snoozedUntil: p.snoozedUntil,
      createdAt: p.createdAt,
      starred: p.starred,
      introducedById: p.introducedById,
      touchesLastYear,
      tie: tieStrength(
        { cadenceDays: cadence, lastTouchAt: p.lastTouchAt, touchesLastYear, starred: p.starred },
        now,
      ),
      health: h.health,
      dueInDays: h.dueInDays,
    });
  }

  const adj: NetworkBase['adj'] = new Map();
  const live = (id: string | null | undefined): id is string => !!id && map.has(id);

  for (const r of db
    .select({
      a: relationships.personId,
      b: relationships.relatedPersonId,
      kind: relationships.kind,
      label: relationships.label,
    })
    .from(relationships)
    .all()) {
    if (!live(r.a) || !live(r.b)) continue;
    const l = REL_LABEL[r.kind] ?? REL_LABEL.other!;
    addLink(
      adj,
      r.a,
      r.b,
      'relationship',
      l.strength,
      r.kind === 'other' && r.label ? r.label : l.label,
      l.phrase,
    );
  }

  for (const p of map.values()) {
    if (live(p.introducedById))
      addLink(adj, p.id, p.introducedById, 'introduced', 0.7, `introduced you`, 'know each other');
  }

  const together = new Map<string, number>();
  for (const g of groups) {
    const ids = [...new Set(g)].filter(live);
    if (ids.length < 2 || ids.length > MAX_TOGETHER) continue;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const k = pairKey(ids[i]!, ids[j]!);
        together.set(k, (together.get(k) ?? 0) + 1);
      }
  }
  for (const [k, n] of together) {
    const [a, b] = k.split('|') as [string, string];
    addLink(
      adj,
      a,
      b,
      'together',
      Math.min(1, 0.4 + 0.15 * n),
      n === 1 ? 'were together once' : `together ${n} times`,
      'have met up',
    );
  }

  const jobs = new Map<string, Job[]>();
  const byCompany = new Map<string, { personId: string; current: boolean }[]>();
  const coName = new Map<string, string>();
  for (const r of db
    .select({
      personId: positions.personId,
      companyId: positions.companyId,
      company: companies.name,
      title: positions.title,
      endedOn: positions.endedOn,
    })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(isNull(companies.deletedAt))
    .all()) {
    if (!live(r.personId)) continue;
    const job = { companyId: r.companyId, company: r.company, title: r.title, current: !r.endedOn };
    const list = jobs.get(r.personId) ?? [];
    list.push(job);
    jobs.set(r.personId, list);
    const at = byCompany.get(r.companyId) ?? [];
    at.push({ personId: r.personId, current: job.current });
    byCompany.set(r.companyId, at);
    coName.set(r.companyId, r.company);
  }
  for (const [coId, list] of byCompany) {
    const uniq = new Map<string, boolean>();
    for (const x of list) uniq.set(x.personId, (uniq.get(x.personId) ?? false) || x.current);
    if (uniq.size < 2 || uniq.size > MAX_COLLEAGUES) continue;
    const ids = [...uniq.keys()];
    const name = coName.get(coId)!;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const both = uniq.get(ids[i]!) && uniq.get(ids[j]!);
        addLink(
          adj,
          ids[i]!,
          ids[j]!,
          'work',
          both ? 0.5 : 0.35,
          both ? `both at ${name}` : `both worked at ${name}`,
          both ? `work together at ${name}` : `worked together at ${name}`,
        );
      }
  }

  const tagMap = new Map<string, string[]>();
  for (const r of db
    .select({ personId: personTags.personId, name: tags.name })
    .from(personTags)
    .innerJoin(tags, eq(tags.id, personTags.tagId))
    .all()) {
    if (!live(r.personId)) continue;
    const list = tagMap.get(r.personId) ?? [];
    list.push(r.name);
    tagMap.set(r.personId, list);
  }

  return { now, people: map, adj, jobs, tags: tagMap };
}

/** Primary (else first) phone for a few people, for "Open in Messages". */
export function phonesFor(db: Database, ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  // Chunked: SQLite caps bound variables.
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const rows = db
      .select({
        personId: contactMethods.personId,
        value: contactMethods.value,
        primary: contactMethods.isPrimary,
      })
      .from(contactMethods)
      .where(and(eq(contactMethods.kind, 'phone'), inArray(contactMethods.personId, chunk)))
      .orderBy(sql`${contactMethods.isPrimary} desc`, contactMethods.sort)
      .all();
    for (const r of rows) if (!out.has(r.personId)) out.set(r.personId, r.value);
  }
  return out;
}

// ─── Warm intro finder ────────────────────────────────────────────────────────

export interface IntroTarget {
  id: string;
  name: string;
  firstName: string;
  /** "Engineer at Stripe", "used to work at Stripe", "tagged investor". */
  why: string;
  tie: number;
}

export interface IntroPath {
  bridge: { id: string; name: string; firstName: string; tie: number };
  target: IntroTarget;
  link: Link;
  /** Other people in the target group this bridge also knows. */
  alsoKnows: { id: string; name: string }[];
  score: number;
}

export interface IntroResult {
  query: string;
  /** What the query matched: companies, a tag, a job title. */
  matched: string[];
  /** The company name to use in drafts, when the query was a company. */
  about: string;
  /** People in the group you know well enough to ask yourself. */
  direct: IntroTarget[];
  paths: IntroPath[];
  /** In the group, but you barely know them and nobody links you. */
  cold: IntroTarget[];
  total: number;
}

const DIRECT_TIE = 0.5;

/** "Who can get me to someone at Stripe?" Matches companies, tags and job titles. */
export function findIntros(base: NetworkBase, query: string): IntroResult {
  const q = query.trim();
  const nq = normalizePlace(q);
  const result: IntroResult = {
    query: q,
    matched: [],
    about: q,
    direct: [],
    paths: [],
    cold: [],
    total: 0,
  };
  if (nq.length < 2) return result;

  const targets = new Map<string, IntroTarget>();
  const companyNames = new Set<string>();
  const add = (id: string, why: string) => {
    const p = base.people.get(id);
    if (!p || targets.has(id)) return;
    targets.set(id, { id, name: p.name, firstName: p.firstName, why, tie: p.tie });
  };
  for (const [personId, list] of base.jobs) {
    for (const j of list) {
      const cn = normalizePlace(j.company);
      if (cn === nq || cn.startsWith(`${nq} `) || (nq.length >= 4 && cn.includes(nq))) {
        companyNames.add(j.company);
        add(
          personId,
          j.current
            ? j.title
              ? `${j.title} at ${j.company}`
              : `at ${j.company}`
            : `used to work at ${j.company}`,
        );
      }
    }
  }
  // Current jobs first: re-mark people who also have a current job there.
  for (const [personId, list] of base.jobs) {
    const t = targets.get(personId);
    if (!t || !t.why.startsWith('used')) continue;
    const curr = list.find((j) => j.current && companyNames.has(j.company));
    if (curr) t.why = curr.title ? `${curr.title} at ${curr.company}` : `at ${curr.company}`;
  }
  let tagHit: string | null = null;
  for (const [personId, list] of base.tags) {
    const t = list.find((x) => normalizePlace(x) === nq);
    if (t) {
      tagHit = t;
      add(personId, `tagged ${t}`);
    }
  }
  let titleHit = false;
  if (nq.length >= 3) {
    for (const [personId, list] of base.jobs) {
      const j = list.find((x) => x.current && x.title && normalizePlace(x.title).includes(nq));
      if (j) {
        titleHit = true;
        add(personId, `${j.title} at ${j.company}`);
      }
    }
  }
  if (companyNames.size) result.matched.push(...[...companyNames].slice(0, 4));
  if (tagHit) result.matched.push(`tag “${tagHit}”`);
  if (titleHit) result.matched.push(`job titles with “${q}”`);
  if (companyNames.size === 1) result.about = [...companyNames][0]!;

  result.total = targets.size;
  const bridges = new Map<string, IntroPath>();
  for (const t of targets.values()) {
    if (t.tie >= DIRECT_TIE) result.direct.push(t);
    const near = base.adj.get(t.id);
    if (!near) continue;
    for (const [bId, link] of near) {
      const b = base.people.get(bId);
      if (!b) continue;
      // Someone in the group only bridges to a colleague you barely know,
      // and only if you know them well yourself.
      if (targets.has(bId) && (b.tie < DIRECT_TIE || t.tie >= DIRECT_TIE)) continue;
      const score = Math.round(b.tie * link.strength * 100) / 100;
      if (score < 0.12) continue;
      const cur = bridges.get(bId);
      if (!cur) {
        bridges.set(bId, {
          bridge: { id: b.id, name: b.name, firstName: b.firstName, tie: b.tie },
          target: t,
          link,
          alsoKnows: [],
          score,
        });
      } else if (score > cur.score) {
        cur.alsoKnows.push({ id: cur.target.id, name: cur.target.name });
        cur.target = t;
        cur.link = link;
        cur.score = score;
      } else cur.alsoKnows.push({ id: t.id, name: t.name });
    }
  }
  // Prefer bridges to people you don't already know well.
  result.paths = [...bridges.values()]
    .map((p) => ({ ...p, score: p.target.tie >= DIRECT_TIE ? p.score * 0.6 : p.score }))
    .sort((a, b) => b.score - a.score || a.bridge.name.localeCompare(b.bridge.name))
    .slice(0, 12);
  const bridged = new Set(result.paths.map((p) => p.target.id));
  for (const p of result.paths) for (const a of p.alsoKnows) bridged.add(a.id);
  result.direct.sort((a, b) => b.tie - a.tie || a.name.localeCompare(b.name));
  result.direct = result.direct.slice(0, 12);
  result.cold = [...targets.values()]
    .filter((t) => t.tie < DIRECT_TIE && !bridged.has(t.id))
    .sort((a, b) => b.tie - a.tie || a.name.localeCompare(b.name))
    .slice(0, 12);
  return result;
}

/** Companies with the most people, for "try one of these" chips. */
export function topCompanies(base: NetworkBase, limit = 8): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const list of base.jobs.values())
    for (const j of new Set(list.filter((x) => x.current).map((x) => x.company)))
      counts.set(j, (counts.get(j) ?? 0) + 1);
  return [...counts.entries()]
    .filter(([, n]) => n >= 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

// ─── Graph ────────────────────────────────────────────────────────────────────

export interface GraphNode {
  id: string;
  name: string;
  initials: string;
  color: string;
  degree: number;
  tie: number;
  focus: boolean;
}

export interface GraphEdge {
  a: string;
  b: string;
  strength: number;
  label: string;
  kinds: LinkKind[];
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  focus: NetPerson | null;
  /** The focus person's links, strongest first, for the list beside the graph. */
  links: { id: string; name: string; label: string; strength: number }[];
  /** Everyone with any link, before the cap. */
  connected: number;
}

export const ALL_LINK_KINDS: LinkKind[] = ['relationship', 'together', 'introduced', 'work'];

function filteredNeighbours(base: NetworkBase, id: string, kinds: Set<LinkKind>) {
  const out: [string, Link][] = [];
  for (const [other, l] of base.adj.get(id) ?? []) {
    if (l.kinds.some((k) => kinds.has(k))) out.push([other, l]);
  }
  return out;
}

/**
 * Around one person (them, the people they link to, and a few of those
 * people's links), or with no one picked, the best-connected people you know.
 * Capped so the drawing stays readable on a phone.
 */
export function graphData(
  base: NetworkBase,
  opts: { focusId?: string | null; kinds?: LinkKind[]; limit?: number } = {},
): GraphData {
  const kinds = new Set(opts.kinds?.length ? opts.kinds : ALL_LINK_KINDS);
  const limit = opts.limit ?? 60;
  const degree = new Map<string, number>();
  // For picking the overview: work links count for less, since one company
  // links everyone there to everyone else.
  const weight = new Map<string, number>();
  for (const id of base.people.keys()) {
    const list = filteredNeighbours(base, id, kinds);
    if (!list.length) continue;
    degree.set(id, list.length);
    weight.set(
      id,
      list.reduce(
        (s, [, l]) => s + (l.kinds.length === 1 && l.kinds[0] === 'work' ? 0.15 : l.strength),
        0,
      ),
    );
  }
  const focus = opts.focusId ? (base.people.get(opts.focusId) ?? null) : null;
  const chosen = new Set<string>();
  let links: GraphData['links'] = [];
  if (focus) {
    chosen.add(focus.id);
    const first = filteredNeighbours(base, focus.id, kinds).sort(
      (a, b) => b[1].strength - a[1].strength,
    );
    links = first.map(([id, l]) => ({
      id,
      name: base.people.get(id)!.name,
      label: l.label,
      strength: l.strength,
    }));
    for (const [id] of first.slice(0, Math.min(40, limit - 1))) chosen.add(id);
    // A second ring: the strongest links of the first ring, while there's room.
    const second: [string, number][] = [];
    for (const [id] of first.slice(0, 40)) {
      for (const [o, l] of filteredNeighbours(base, id, kinds)) {
        if (!chosen.has(o)) second.push([o, l.strength]);
      }
    }
    second.sort((a, b) => b[1] - a[1]);
    for (const [o] of second) {
      if (chosen.size >= limit) break;
      chosen.add(o);
    }
  } else {
    const ranked = [...weight.entries()].sort(
      (a, b) =>
        b[1] - a[1] || base.people.get(a[0])!.name.localeCompare(base.people.get(b[0])!.name),
    );
    for (const [id] of ranked.slice(0, limit)) chosen.add(id);
  }
  const edges: GraphEdge[] = [];
  for (const id of chosen) {
    for (const [o, l] of filteredNeighbours(base, id, kinds)) {
      if (id < o && chosen.has(o))
        edges.push({
          a: id,
          b: o,
          // Work-only links pull less, so a company doesn't collapse into a ball.
          strength: l.kinds.length === 1 && l.kinds[0] === 'work' ? l.strength * 0.4 : l.strength,
          label: l.label,
          kinds: l.kinds,
        });
    }
  }
  const nodes: GraphNode[] = [...chosen].map((id) => {
    const p = base.people.get(id)!;
    return {
      id,
      name: p.name,
      initials: p.initials,
      color: p.circle?.color ?? 'neutral',
      degree: degree.get(id) ?? 0,
      tie: p.tie,
      focus: id === focus?.id,
    };
  });
  return { nodes, edges, focus, links, connected: degree.size };
}

// ─── Places and travel ────────────────────────────────────────────────────────

export interface Place {
  key: string;
  name: string;
  region: string | null;
  country: string | null;
  count: number;
  due: number;
  lat: number | null;
  lon: number | null;
  /** A few names, closest first, for the list. */
  sample: { id: string; name: string }[];
}

export interface PlacesData {
  places: Place[];
  /** People with no city on their record. */
  unplaced: number;
  home: string | null;
}

export const HOME_SETTING = 'network.home';
export const TRIPS_SETTING = 'network.trips';
export const CALENDAR_TRIPS_SETTING = 'network.trips.calendar';

export interface SavedTrip {
  id: string;
  city: string;
  startOn: string;
  endOn: string | null;
}

export function homeCity(db: Database): string | null {
  return getSetting<string>(db, HOME_SETTING) ?? null;
}

export function placesData(db: Database, base: NetworkBase): PlacesData {
  const groups = new Map<string, NetPerson[]>();
  let unplaced = 0;
  for (const p of base.people.values()) {
    if (!p.placeKey) {
      unplaced++;
      continue;
    }
    const list = groups.get(p.placeKey) ?? [];
    list.push(p);
    groups.set(p.placeKey, list);
  }
  const places: Place[] = [];
  for (const [key, list] of groups) {
    const names = new Map<string, number>();
    for (const p of list) names.set(p.city!.trim(), (names.get(p.city!.trim()) ?? 0) + 1);
    const name = [...names.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const pick = <T>(f: (p: NetPerson) => T | null) => {
      const c = new Map<T, number>();
      for (const p of list) {
        const v = f(p);
        if (v) c.set(v, (c.get(v) ?? 0) + 1);
      }
      return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    };
    const region = pick((p) => p.region?.trim() || null);
    const country = pick((p) => p.country?.trim() || null);
    const withCoords = list.filter((p) => p.lat != null && p.lon != null);
    let lat: number | null = null;
    let lon: number | null = null;
    if (withCoords.length) {
      lat = withCoords.reduce((s, p) => s + p.lat!, 0) / withCoords.length;
      lon = withCoords.reduce((s, p) => s + p.lon!, 0) / withCoords.length;
    } else {
      const known = lookupCity(name, country && country.length === 2 ? country : null);
      if (known) ({ lat, lon } = known);
    }
    places.push({
      key,
      name,
      region,
      country,
      count: list.length,
      due: list.filter((p) => p.health === 'due').length,
      lat,
      lon,
      sample: [...list]
        .sort((a, b) => b.tie - a.tie || a.name.localeCompare(b.name))
        .slice(0, 4)
        .map((p) => ({ id: p.id, name: p.name })),
    });
  }
  places.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const home = homeCity(db) ?? places[0]?.name ?? null;
  return { places, unplaced, home };
}

export interface TravelPerson {
  id: string;
  name: string;
  firstName: string;
  city: string | null;
  health: TouchHealth;
  dueInDays: number | null;
  lastTouchAt: Date | null;
  tie: number;
  phone: string | null;
  /** km from the city centre, for people in a neighbouring town. */
  nearKm: number | null;
}

export interface TravelData {
  city: string;
  key: string;
  people: TravelPerson[];
  /** Everyone there and nearby, before the limit. */
  total: number;
  due: number;
  nearby: number;
}

/** Everyone in (or within `radiusKm` of) a city, overdue first. */
export function travelData(
  db: Database,
  base: NetworkBase,
  city: string,
  opts: { radiusKm?: number; limit?: number } = {},
): TravelData {
  const key = placeKey(city);
  const radius = opts.radiusKm ?? 60;
  const known = lookupCity(city);
  // A centre: the built-in city, else the average of people there with coordinates.
  let centre: { lat: number; lon: number } | null = known;
  const here = [...base.people.values()].filter(
    (p) => p.placeKey === key || (known && lookupCity(p.city)?.name === known.name),
  );
  if (!centre) {
    const pts = here.filter((p) => p.lat != null && p.lon != null);
    if (pts.length)
      centre = {
        lat: pts.reduce((s, p) => s + p.lat!, 0) / pts.length,
        lon: pts.reduce((s, p) => s + p.lon!, 0) / pts.length,
      };
  }
  const ids = new Set(here.map((p) => p.id));
  const near: { p: NetPerson; km: number }[] = [];
  if (centre) {
    for (const p of base.people.values()) {
      if (ids.has(p.id)) continue;
      let at: { lat: number; lon: number } | null =
        p.lat != null && p.lon != null ? { lat: p.lat, lon: p.lon } : null;
      if (!at && p.city)
        at = lookupCity(p.city, p.country && p.country.length === 2 ? p.country : null);
      if (!at) continue;
      const km = distanceKm(centre, at);
      if (km <= radius) near.push({ p, km: Math.round(km) });
    }
  }
  // Overdue first; within that, people in the city before neighbouring towns, closest ties first.
  const rank = (x: { p: NetPerson; km: number | null }) =>
    (x.p.health === 'due' ? 0 : x.p.health === 'soon' ? 1 : 2) * 10 +
    (x.km != null ? 2 : 0) -
    x.p.tie;
  const list = [...here.map((p) => ({ p, km: null as number | null })), ...near].sort(
    (a, b) => rank(a) - rank(b) || a.p.name.localeCompare(b.p.name),
  );
  const top = list.slice(0, opts.limit ?? 150);
  const phones = phonesFor(
    db,
    top.map((x) => x.p.id),
  );
  const display = here[0]?.city?.trim() || known?.name || city.trim();
  return {
    city: display,
    key,
    people: top.map(({ p, km }) => ({
      id: p.id,
      name: p.name,
      firstName: p.firstName,
      city: p.city,
      health: p.health,
      dueInDays: p.dueInDays,
      lastTouchAt: p.lastTouchAt,
      tie: p.tie,
      phone: phones.get(p.id) ?? null,
      nearKm: km,
    })),
    total: list.length,
    due: list.filter((x) => x.p.health === 'due').length,
    nearby: near.length,
  };
}

export interface UpcomingTrip {
  id: string;
  city: string;
  startOn: string;
  endOn: string | null;
  source: 'manual' | 'calendar';
  titles: string[];
  people: number;
  due: number;
}

/** Trips you added and trips found on your calendar, from today on. */
export function upcomingTrips(db: Database, base: NetworkBase, today: string): UpcomingTrip[] {
  const saved = getSetting<SavedTrip[]>(db, TRIPS_SETTING) ?? [];
  const cal = getSetting<{ trips: DetectedTrip[] }>(db, CALENDAR_TRIPS_SETTING)?.trips ?? [];
  const dismissed = new Set(getSetting<string[]>(db, `${CALENDAR_TRIPS_SETTING}.dismissed`) ?? []);
  const counts = (city: string) => {
    const key = placeKey(city);
    let people = 0;
    let due = 0;
    for (const p of base.people.values()) {
      if (p.placeKey !== key) continue;
      people++;
      if (p.health === 'due') due++;
    }
    return { people, due };
  };
  const out: UpcomingTrip[] = [
    ...saved.map((t) => ({ ...t, source: 'manual' as const, titles: [] })),
    ...cal
      .filter((t) => !dismissed.has(t.id))
      .map((t) => ({
        id: t.id,
        city: t.city,
        startOn: t.startOn,
        endOn: t.endOn,
        source: 'calendar' as const,
        titles: t.titles,
      })),
  ]
    .filter((t) => (t.endOn ?? t.startOn) >= today)
    .map((t) => ({ ...t, ...counts(t.city) }));
  // A trip you added and the same one on the calendar: keep yours.
  const seen = new Set<string>();
  return out
    .sort((a, b) => a.startOn.localeCompare(b.startOn) || (a.source === 'manual' ? -1 : 1))
    .filter((t) => {
      const k = `${placeKey(t.city)}:${t.startOn}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

// ─── Gatherings ───────────────────────────────────────────────────────────────

export interface GatherScope {
  city?: string | null;
  circleId?: string | null;
  tag?: string | null;
}

export interface GatherResult {
  picks: (GatherPick & { phone: string | null })[];
  /** People in scope (live, not snoozed). */
  pool: number;
  due: number;
}

/** A group of people in a city, circle or tag who'd enjoy a night together. */
export function planGathering(
  db: Database,
  base: NetworkBase,
  scope: GatherScope,
  opts: { size: number; seed?: number; skip?: string[]; keep?: string[] },
): GatherResult {
  const cityKey = scope.city ? placeKey(scope.city) : null;
  const tagKey = scope.tag ? normalizePlace(scope.tag) : null;
  const now = base.now;
  const candidates: GatherCandidate[] = [];
  for (const p of base.people.values()) {
    if (cityKey && p.placeKey !== cityKey) continue;
    if (scope.circleId && p.circle?.id !== scope.circleId) continue;
    const tagsOf = base.tags.get(p.id) ?? [];
    if (tagKey && !tagsOf.some((t) => normalizePlace(t) === tagKey)) continue;
    if (p.snoozedUntil && p.snoozedUntil > now) continue;
    const overdueDays = p.dueInDays != null && p.dueInDays <= 0 ? -p.dueInDays : null;
    const overdue =
      p.health === 'due' && p.cadence
        ? 0.3 + (overdueDays ?? 0) / p.cadence
        : p.health === 'soon'
          ? 0.15
          : 0;
    candidates.push({
      id: p.id,
      name: p.name,
      firstName: p.firstName,
      overdue,
      overdueDays,
      tie: p.tie,
      tags: tagsOf,
      companies: (base.jobs.get(p.id) ?? []).filter((j) => j.current).map((j) => j.company),
      circleId: p.circle?.id ?? null,
    });
  }
  const links = new Map<string, PairLink>();
  const inPool = new Set(candidates.map((c) => c.id));
  for (const c of candidates) {
    for (const [o, l] of base.adj.get(c.id) ?? []) {
      if (c.id < o && inPool.has(o)) links.set(pairKey(c.id, o), l);
    }
  }
  const picks = pickGathering(candidates, links, {
    size: opts.size,
    seed: opts.seed,
    skip: new Set(opts.skip ?? []),
    keep: opts.keep,
  });
  const phones = phonesFor(
    db,
    picks.map((p) => p.id),
  );
  return {
    picks: picks.map((p) => ({ ...p, phone: phones.get(p.id) ?? null })),
    pool: candidates.length,
    due: candidates.filter((c) => c.overdue >= 0.3).length,
  };
}

// ─── Occasions ────────────────────────────────────────────────────────────────

export interface Occasion extends UpcomingDate {
  age: number | null;
  milestone: string | null;
  ideas: GiftIdea[];
}

/** How many dates get their notes read; the rest are listed without ideas. */
const OCCASION_IDEAS_CAP = 40;

/** Everything written about someone that might hint at a gift. */
export function giftSources(db: Database, personId: string) {
  const out: { text: string; kind: string; at: Date | null }[] = [];
  const p = db
    .select({ summary: people.summary, howWeMet: people.howWeMet, updatedAt: people.updatedAt })
    .from(people)
    .where(eq(people.id, personId))
    .get();
  if (p?.summary) out.push({ text: p.summary, kind: 'summary', at: p.updatedAt });
  const noteRows = db
    .selectDistinct({ body: notes.body, at: notes.createdAt })
    .from(notes)
    .leftJoin(noteMentions, eq(noteMentions.noteId, notes.id))
    .where(
      and(
        isNull(notes.deletedAt),
        sql`(${notes.personId} = ${personId} or ${noteMentions.personId} = ${personId})`,
      ),
    )
    .orderBy(sql`${notes.createdAt} desc`)
    .limit(60)
    .all();
  for (const n of noteRows) out.push({ text: n.body, kind: 'note', at: n.at });
  for (const t of db
    .select({ body: talkingPoints.body, at: talkingPoints.createdAt })
    .from(talkingPoints)
    .where(eq(talkingPoints.personId, personId))
    .orderBy(sql`${talkingPoints.createdAt} desc`)
    .limit(30)
    .all())
    out.push({ text: t.body, kind: 'talking point', at: t.at });
  for (const t of db
    .select({ body: touches.body, at: touches.occurredAt })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(
      and(
        eq(touchPeople.personId, personId),
        isNull(touches.deletedAt),
        sql`${touches.body} is not null`,
      ),
    )
    .orderBy(sql`${touches.occurredAt} desc`)
    .limit(30)
    .all())
    if (t.body) out.push({ text: t.body, kind: 'touch', at: t.at });
  return out;
}

/** Birthdays and anniversaries coming up, each with ideas from your notes. */
export function occasions(
  db: Database,
  today: string,
  days = 45,
  /** Which ones need gift ideas (each reads that person's notes): the ones on screen. */
  withIdeas = { from: 0, count: OCCASION_IDEAS_CAP },
): Occasion[] {
  const dates = upcomingDates(db, today, days).filter((d) => d.daysAway <= days);
  return dates.map((d, i) => {
    const age = d.kind === 'other' ? null : ageOn(d.year, d.nextYear);
    return {
      ...d,
      age,
      milestone: milestone(d.kind, age),
      ideas:
        i >= withIdeas.from && i < withIdeas.from + withIdeas.count
          ? giftIdeas(giftSources(db, d.person.id))
          : [],
    };
  });
}

/** For Today: dates inside the gift window (a week out) and trips coming up soon. */
export function networkHeadsUp(db: Database, today: string) {
  const soonDates = upcomingDates(db, today, 7).filter(
    (d) => d.daysAway <= 7 && d.kind !== 'other',
  );
  return { birthdays: soonDates };
}

/** How many of a person's important dates exist at all (for empty states). */
export function countDates(db: Database): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(importantDates)
      .innerJoin(people, eq(people.id, importantDates.personId))
      .where(and(isNull(people.deletedAt), isNull(people.archivedAt)))
      .get()?.n ?? 0
  );
}

/**
 * Trips in the next `days` days with how many people live there, for Today.
 * Light on purpose: reads people's cities only, not the whole network.
 */
export function tripsSoon(
  db: Database,
  today: string,
  days = 21,
): { id: string; city: string; startOn: string; endOn: string | null; people: number }[] {
  const saved = getSetting<SavedTrip[]>(db, TRIPS_SETTING) ?? [];
  const cal = getSetting<{ trips: DetectedTrip[] }>(db, CALENDAR_TRIPS_SETTING)?.trips ?? [];
  const dismissed = new Set(getSetting<string[]>(db, `${CALENDAR_TRIPS_SETTING}.dismissed`) ?? []);
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const list = [...saved, ...cal.filter((t) => !dismissed.has(t.id))]
    .filter((t) => (t.endOn ?? t.startOn) >= today && t.startOn <= until)
    .sort((a, b) => a.startOn.localeCompare(b.startOn))
    .filter((t) => {
      const k = `${placeKey(t.city)}:${t.startOn}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  if (list.length === 0) return [];
  const counts = new Map<string, number>();
  for (const r of db
    .select({ city: people.city })
    .from(people)
    .where(
      and(isNull(people.deletedAt), isNull(people.archivedAt), sql`${people.city} is not null`),
    )
    .all()) {
    const k = placeKey(r.city);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return list.slice(0, 3).map((t) => ({
    id: t.id,
    city: t.city,
    startOn: t.startOn,
    endOn: t.endOn ?? null,
    people: counts.get(placeKey(t.city)) ?? 0,
  }));
}
