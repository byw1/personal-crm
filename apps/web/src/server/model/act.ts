/**
 * ⌘K commands that change many people at once ("snooze all Network till
 * January"). `parseAct` in @crm/core reads the words; this finds who they
 * mean, describes the change with a count before anything happens, and
 * runs it with a snapshot so Undo puts everyone back exactly as they were.
 */
import {
  and,
  circles,
  companies,
  eq,
  inArray,
  isNotNull,
  isNull,
  people,
  personTags,
  positions,
  sql,
  tags,
  type Database,
} from '@crm/db';
import {
  cadenceLabel,
  shortDay,
  type ActCommand,
  type ActTarget,
  type ActVocabulary,
} from '@crm/core/shared';
import { allSmartLists } from './smart-lists';
import { addPersonTags, InputError, startOfDay } from './mutations';
import { duePeople } from './today';

export function actVocabulary(db: Database): ActVocabulary {
  const col = (q: string) =>
    (db.$client.prepare(q).all() as { v: string | null }[])
      .map((r) => r.v)
      .filter((v): v is string => !!v);
  return {
    circles: col(`select name as v from circles order by sort`),
    companies: col(
      `select distinct co.name as v from companies co join positions p on p.company_id = co.id
        where co.deleted_at is null and p.ended_on is null`,
    ),
    cities: col(
      `select min(city) as v from people where deleted_at is null and city is not null
        group by city collate nocase`,
    ),
    tags: col(`select name as v from tags order by name`),
    lists: allSmartLists(db).map((l) => l.name),
  };
}

/** Resolves a smart list's saved query to ids (the People screen's own filter). */
export type ListResolver = (query: string) => string[];

/** The ids a target means. Archived people only count for "unarchive". */
export function resolveTarget(
  db: Database,
  target: ActTarget,
  now: Date,
  opts: { archived?: boolean; listIds?: ListResolver } = {},
): string[] {
  const conds = [isNull(people.deletedAt)];
  conds.push(opts.archived ? isNotNull(people.archivedAt) : isNull(people.archivedAt));
  if (target.circle) {
    const c = db
      .select({ id: circles.id })
      .from(circles)
      .where(sql`${circles.name} = ${target.circle} collate nocase`)
      .get();
    if (!c) return [];
    conds.push(eq(people.circleId, c.id));
  }
  if (target.city) conds.push(sql`${people.city} = ${target.city} collate nocase`);
  if (target.starred) conds.push(eq(people.starred, true));
  if (target.neverTouched) conds.push(isNull(people.lastTouchAt));
  if (target.tag) {
    conds.push(
      sql`exists (select 1 from ${personTags} join ${tags} on ${tags.id} = ${personTags.tagId}
          where ${personTags.personId} = ${people.id} and ${tags.name} = ${target.tag} collate nocase)`,
    );
  }
  if (target.company) {
    conds.push(
      sql`exists (select 1 from ${positions} join ${companies} on ${companies.id} = ${positions.companyId}
          where ${positions.personId} = ${people.id} and ${positions.endedOn} is null
            and ${companies.name} = ${target.company} collate nocase)`,
    );
  }
  let ids = db
    .select({ id: people.id })
    .from(people)
    .where(and(...conds))
    .all()
    .map((r) => r.id);
  if (target.due) {
    const due = new Set(duePeople(db, now).map((p) => p.id));
    ids = ids.filter((id) => due.has(id));
  }
  if (target.list) {
    const list = allSmartLists(db).find((l) => l.name.toLowerCase() === target.list!.toLowerCase());
    if (!list || !opts.listIds) return [];
    const inList = new Set(opts.listIds(list.query));
    ids = ids.filter((id) => inList.has(id));
  }
  return ids;
}

/** "in Network", "at Stripe tagged investor", "everyone". */
export function describeTarget(t: ActTarget): string {
  const parts: string[] = [];
  if (t.circle) parts.push(`in ${t.circle}`);
  if (t.company) parts.push(`at ${t.company}`);
  if (t.city) parts.push(`in ${t.city}`);
  if (t.tag) parts.push(`tagged ${t.tag}`);
  if (t.list) parts.push(`on the list ${t.list}`);
  if (t.starred) parts.push('who are starred');
  if (t.neverTouched) parts.push('never in touch');
  if (t.due) parts.push('due for a check-in');
  return parts.length ? parts.join(', ') : 'in your CRM';
}

const people_ = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** "Snooze 12 people in Network until Fri, Jan 1". */
export function describeAct(cmd: ActCommand, count: number): string {
  const who = `${people_(count)} ${describeTarget(cmd.target)}`;
  switch (cmd.verb) {
    case 'snooze':
      return `Snooze ${who} until ${shortDay(cmd.until!)}`;
    case 'unsnooze':
      return `Wake up ${who}`;
    case 'tag':
      return `Tag ${who} “${cmd.tag}”`;
    case 'untag':
      return `Remove the tag “${cmd.tag}” from ${who}`;
    case 'circle':
      return cmd.circle === 'none'
        ? `Take ${who} out of their circle`
        : `Move ${who} to ${cmd.circle}`;
    case 'cadence':
      return `Set ${who} to ${cadenceLabel(cmd.cadenceDays).toLowerCase()}`;
    case 'archive':
      return `Archive ${who}`;
    case 'unarchive':
      return `Unarchive ${who}`;
    case 'star':
      return `Star ${who}`;
    case 'unstar':
      return `Unstar ${who}`;
  }
}

/** Everything a command can change about a person, for Undo. */
interface Snapshot {
  id: string;
  snoozedUntil: Date | null;
  circleId: string | null;
  cadenceDays: number | null;
  archivedAt: Date | null;
  starred: boolean;
}

export interface ActResult {
  count: number;
  message: string;
  undo: () => void;
}

/** Run a command on `ids` (from `resolveTarget`). Returns how to undo it. */
export function runAct(db: Database, cmd: ActCommand, ids: string[]): ActResult {
  if (!ids.length) throw new InputError('Nobody matches that.');
  if (ids.length > 5000) throw new InputError('That’s too many at once. Narrow it down.');
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const idSet = new Set(ids);
    const before: Snapshot[] = t
      .select({
        id: people.id,
        snoozedUntil: people.snoozedUntil,
        circleId: people.circleId,
        cadenceDays: people.cadenceDays,
        archivedAt: people.archivedAt,
        starred: people.starred,
      })
      .from(people)
      .all()
      .filter((p) => idSet.has(p.id));
    const set = (patch: Partial<typeof people.$inferInsert>) => {
      for (let i = 0; i < ids.length; i += 500) {
        t.update(people)
          .set(patch)
          .where(inArray(people.id, ids.slice(i, i + 500)))
          .run();
      }
    };
    let tagUndo: (() => void) | null = null;
    switch (cmd.verb) {
      case 'snooze':
        set({ snoozedUntil: startOfDay(cmd.until!) });
        break;
      case 'unsnooze':
        set({ snoozedUntil: null });
        break;
      case 'archive':
        set({ archivedAt: new Date() });
        break;
      case 'unarchive':
        set({ archivedAt: null });
        break;
      case 'star':
        set({ starred: true });
        break;
      case 'unstar':
        set({ starred: false });
        break;
      case 'cadence':
        set({ cadenceDays: cmd.cadenceDays! });
        break;
      case 'circle': {
        if (cmd.circle === 'none') {
          set({ circleId: null });
          break;
        }
        const c = t
          .select({ id: circles.id })
          .from(circles)
          .where(sql`${circles.name} = ${cmd.circle!} collate nocase`)
          .get();
        if (!c) throw new InputError(`There’s no circle called ${cmd.circle}.`);
        set({ circleId: c.id });
        break;
      }
      case 'tag':
      case 'untag': {
        const name = cmd.tag!.trim();
        const existing = t
          .select({ id: tags.id })
          .from(tags)
          .where(sql`${tags.name} = ${name} collate nocase`)
          .get();
        const had = new Set(
          existing
            ? t
                .select({ personId: personTags.personId })
                .from(personTags)
                .where(eq(personTags.tagId, existing.id))
                .all()
                .map((r) => r.personId)
            : [],
        );
        if (cmd.verb === 'tag') {
          addPersonTags(t, ids, [name]);
          const added = ids.filter((id) => !had.has(id));
          tagUndo = () => {
            const tag = db
              .select({ id: tags.id })
              .from(tags)
              .where(sql`${tags.name} = ${name} collate nocase`)
              .get();
            if (!tag) return;
            for (let i = 0; i < added.length; i += 500) {
              db.delete(personTags)
                .where(
                  and(
                    eq(personTags.tagId, tag.id),
                    inArray(personTags.personId, added.slice(i, i + 500)),
                  ),
                )
                .run();
            }
          };
        } else {
          if (!existing) throw new InputError(`There’s no tag called ${name}.`);
          const removed = ids.filter((id) => had.has(id));
          for (let i = 0; i < removed.length; i += 500) {
            t.delete(personTags)
              .where(
                and(
                  eq(personTags.tagId, existing.id),
                  inArray(personTags.personId, removed.slice(i, i + 500)),
                ),
              )
              .run();
          }
          tagUndo = () => addPersonTags(db, removed, [name]);
        }
        break;
      }
    }
    const message = describeAct(cmd, ids.length).replace(/^(\w+)/, (v) => DONE[v] ?? v);
    return {
      count: ids.length,
      message: `${message}.`,
      undo: () => {
        if (tagUndo) {
          tagUndo();
          return;
        }
        db.transaction((tx2) => {
          const t2 = tx2 as unknown as Database;
          for (const b of before) {
            const { id, ...rest } = b;
            t2.update(people).set(rest).where(eq(people.id, id)).run();
          }
        });
      },
    };
  });
}

const DONE: Record<string, string> = {
  Snooze: 'Snoozed',
  Wake: 'Woke',
  Tag: 'Tagged',
  Remove: 'Removed',
  Take: 'Took',
  Move: 'Moved',
  Set: 'Set',
  Archive: 'Archived',
  Unarchive: 'Unarchived',
  Star: 'Starred',
  Unstar: 'Unstarred',
};
