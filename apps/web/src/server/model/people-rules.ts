import {
  and,
  circles,
  companies,
  contactMethods,
  customFields,
  customValues,
  eq,
  importantDates,
  isNull,
  notes,
  or,
  people,
  personTags,
  positions,
  reminders,
  searchIndex,
  sql,
  touches,
  touchPeople,
  type Database,
} from '@crm/db';
import { effectiveCadence, touchHealth } from '@crm/core';
import { customValue, touchValue, type PeopleRules, type Rule } from '@/lib/people-rules';

/**
 * Turns and/or rules into one SQL condition on `people`. Every rule is a
 * yes/no question about a person; "not" is the exact opposite, so someone with
 * no city counts as "not in Austin".
 */

type SQL = ReturnType<typeof sql>;

const DAY = 86_400_000;

const inIds = (ids: string[]) =>
  sql`${people.id} in (select value from json_each(${JSON.stringify(ids)}))`;

const contains = (
  col: SQL | typeof companies.name | typeof positions.title | typeof customValues.value,
  text: string,
) => sql`${col} like ${`%${text.replace(/[\\%_]/g, '\\$&')}%`} escape '\\'`;

/** People whose check-in health is `want`. Health depends on the clock, so it's worked out here. */
function withHealth(db: Database, want: string, now: Date): string[] {
  return db
    .select({
      id: people.id,
      last: people.lastTouchAt,
      created: people.createdAt,
      own: people.cadenceDays,
      snoozed: people.snoozedUntil,
      circle: circles.cadenceDays,
    })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(isNull(people.deletedAt))
    .all()
    .filter(
      (p) =>
        touchHealth(p.last ?? p.created, effectiveCadence(p.own, p.circle), now, p.snoozed)
          .health === want,
    )
    .map((p) => p.id);
}

/** Month and day of today and the next `days` days, as 1231. */
function daysAhead(today: string, days: number): number[] {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const out = new Set<number>();
  for (let i = 0; i <= Math.min(days, 366); i++) {
    const at = new Date(Date.UTC(y, m - 1, d + i));
    out.add((at.getUTCMonth() + 1) * 100 + at.getUTCDate());
  }
  // Leap-day birthdays are kept on Feb 28 in other years.
  if (out.has(228)) out.add(229);
  return [...out];
}

const hasContact = (kind: 'email' | 'phone') =>
  sql`exists (select 1 from ${contactMethods} where ${contactMethods.personId} = ${people.id} and ${contactMethods.kind} = ${kind})`;

const currentJob = (cond: SQL) =>
  sql`exists (select 1 from ${positions} join ${companies} on ${companies.id} = ${positions.companyId}
    where ${positions.personId} = ${people.id} and ${positions.endedOn} is null
      and ${companies.deletedAt} is null and ${cond})`;

/** One of your own fields. A deleted field matches nobody, so its "not" matches everyone. */
function customCondition(db: Database, r: Rule): SQL {
  const { fieldId, text } = customValue(r.value);
  const field = db
    .select({ kind: customFields.kind })
    .from(customFields)
    .where(and(eq(customFields.id, fieldId), isNull(customFields.deletedAt)))
    .get();
  if (!field) return sql`0`;
  const compare = (): SQL => {
    if (r.op === 'filled' || r.op === 'empty') return sql`1`;
    const by = r.op === 'atleast' ? sql`>=` : r.op === 'atmost' ? sql`<=` : sql`=`;
    switch (field.kind) {
      case 'number': {
        const n = Number(text);
        return Number.isFinite(n) ? sql`cast(${customValues.value} as real) ${by} ${n}` : sql`0`;
      }
      case 'date':
        return sql`${customValues.value} ${by} ${text}`;
      case 'choice':
      case 'yesno':
        return sql`${customValues.value} = ${text} collate nocase`;
      default:
        return contains(customValues.value, text);
    }
  };
  // Asked once, not once a person: the field's own index finds the few who match.
  return sql`${people.id} in (select ${customValues.personId} from ${customValues}
    where ${customValues.fieldId} = ${fieldId} and ${compare()})`;
}

/** The question asked positively; `op` decides which way round it counts. */
function positive(db: Database, r: Rule, now: Date, today: string): SQL {
  const some = r.op === 'filled' || r.op === 'empty';
  switch (r.field) {
    case 'city':
    case 'region':
    case 'country': {
      const col = people[r.field];
      return some ? sql`trim(${col}) <> ''` : sql`${col} = ${r.value} collate nocase`;
    }
    case 'company':
      return currentJob(some ? sql`1` : contains(companies.name, r.value));
    case 'title':
      return currentJob(
        some ? sql`trim(${positions.title}) <> ''` : contains(positions.title, r.value),
      );
    case 'circle':
      return r.value === 'none'
        ? sql`${people.circleId} is null`
        : sql`${people.circleId} = ${r.value}`;
    case 'tag':
      return sql`exists (select 1 from ${personTags} where ${personTags.personId} = ${people.id} and ${personTags.tagId} = ${r.value})`;
    case 'starred':
      return sql`${people.starred} = 1`;
    case 'health':
      return inIds(withHealth(db, r.value, now));
    case 'mentions': {
      // Their own details, and the notes about them.
      const hits = searchIndex(db, r.value, { kinds: ['person', 'note'], limit: 100_000 });
      const ids = (kind: string) => hits.filter((h) => h.kind === kind).map((h) => h.id);
      return sql`(${inIds(ids('person'))} or exists (select 1 from ${notes}
        where ${notes.personId} = ${people.id}
          and ${notes.id} in (select value from json_each(${JSON.stringify(ids('note'))}))))`;
    }
    case 'custom':
      return customCondition(db, r);
    case 'added':
      return sql`${people.createdAt} >= ${now.getTime() - Number(r.value) * DAY}`;
    case 'birthday':
      return sql`exists (select 1 from ${importantDates} where ${importantDates.personId} = ${people.id}
        and ${importantDates.kind} = 'birthday' and ${importantDates.month} * 100 + ${importantDates.day}
          in (select value from json_each(${JSON.stringify(daysAhead(today, Number(r.value)))})))`;
    case 'touch': {
      const { kind, days } = touchValue(r.value);
      const since = r.op === 'never' ? null : now.getTime() - days * DAY;
      return sql`exists (select 1 from ${touchPeople} join ${touches} on ${touches.id} = ${touchPeople.touchId}
        where ${touchPeople.personId} = ${people.id} and ${touches.deletedAt} is null
          ${kind === 'any' ? sql`` : sql`and ${touches.kind} = ${kind}`}
          ${since === null ? sql`` : sql`and ${touches.occurredAt} >= ${since}`})`;
    }
    case 'has':
      switch (r.value) {
        case 'email':
        case 'phone':
          return hasContact(r.value);
        case 'birthday':
          return sql`exists (select 1 from ${importantDates} where ${importantDates.personId} = ${people.id} and ${importantDates.kind} = 'birthday')`;
        case 'note':
          return sql`exists (select 1 from ${notes} where ${notes.personId} = ${people.id} and ${notes.deletedAt} is null)`;
        default:
          return sql`exists (select 1 from ${reminders} where ${reminders.personId} = ${people.id} and ${reminders.doneAt} is null and ${reminders.deletedAt} is null)`;
      }
  }
}

const NEGATIVE = new Set(['not', 'empty', 'notin', 'never']);

export function rulesCondition(db: Database, rules: PeopleRules, now: Date, today: string): SQL {
  const one = (r: Rule) => {
    const yes = positive(db, r, now, today);
    return NEGATIVE.has(r.op) ? sql`not coalesce((${yes}), 0)` : sql`coalesce((${yes}), 0)`;
  };
  const [inner, outer] = rules.match === 'all' ? [or, and] : [and, or];
  return outer(...rules.groups.map((g) => inner(...g.map(one))))!;
}
