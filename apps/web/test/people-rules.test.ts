import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  customFields,
  eq,
  importantDates,
  openSqlite,
  people,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { todayIn } from '@crm/core';
import { cleanPeopleQuery, parsePeopleQuery } from '../src/lib/people-query';
import {
  RULE_FIELDS,
  blankRule,
  describeRules,
  encodeRules,
  opsOf,
  parseRules,
  type PeopleRules,
  type Rule,
  type RuleField,
  type RuleOp,
} from '../src/lib/people-rules';

vi.mock('server-only', () => ({}));
let db: Database;
vi.mock('../src/server/db', () => ({ db: () => db }));

const { filterFromQuery, pagePeople } = await import('../src/server/people');
const { createField, setFieldValue } = await import('../src/server/model/fields');
const m = await import('../src/server/model/mutations');

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/db/migrations',
);

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const r = (field: RuleField, op: RuleOp, value = ''): Rule => ({ field, op, value });
const ago = (days: number) => new Date(Date.now() - days * 864e5);
const find = (match: PeopleRules['match'], ...groups: Rule[][]) => {
  const query = cleanPeopleQuery({ rules: encodeRules({ match, groups }) });
  return pagePeople(filterFromQuery(parsePeopleQuery(query)), {
    offset: 0,
    limit: 100,
  }).people.map((p) => p.firstName);
};

describe('rules in the address', () => {
  it('survive the trip, and unfinished or unknown ones drop out', () => {
    const rules: PeopleRules = {
      match: 'all',
      groups: [[r('city', 'is', 'Austin'), r('city', 'is', ' ')], [r('touch', 'notin', 'text:60')]],
    };
    expect(parseRules(encodeRules(rules))).toEqual({
      match: 'all',
      groups: [[r('city', 'is', 'Austin')], [r('touch', 'notin', 'text:60')]],
    });
    for (const bad of [
      'nope',
      '{}',
      '["all"]',
      '["all",[["toString","is","x"]]]',
      '["all",[["city","toString","x"]]]',
      '["all",[["touch","in","text:0"]]]',
      '["all",[["touch","in","wave:5"]]]',
      '["all",[["added","in","1.5"]]]',
      '["all",[["health","is","sick"]]]',
    ])
      expect(parseRules(bad), bad).toBeNull();
    expect(cleanPeopleQuery('rules=nope&starred=1')).toBe('starred=1');
  });

  it('read as a sentence', () => {
    const names = {
      circles: [{ id: 'c1', name: 'Close' }],
      tags: [{ id: 't1', name: 'climbing' }],
      fields: [
        { id: 'f1', name: 'Diet', kind: 'choice' as const, options: ['Vegan'] },
        { id: 'f2', name: 'Met on', kind: 'date' as const, options: [] },
      ],
    };
    expect(
      describeRules(
        {
          match: 'all',
          groups: [
            [r('custom', 'is', 'f1:Vegan')],
            [r('custom', 'atleast', 'f2:2026-01-03')],
            [r('custom', 'empty', 'gone:')],
          ],
        },
        names,
      ),
    ).toBe('Diet is Vegan, and Met on is on or after January 3, 2026, and no deleted field');
    expect(
      describeRules(
        {
          match: 'all',
          groups: [
            [r('city', 'is', 'Austin'), r('city', 'is', 'Dallas')],
            [r('touch', 'notin', 'text:60')],
          ],
        },
        names,
      ),
    ).toBe('In Austin or in Dallas, and not texted in 60 days');
    expect(
      describeRules(
        {
          match: 'any',
          groups: [[r('circle', 'is', 'c1'), r('tag', 'not', 't1')], [r('starred', 'is')]],
        },
        names,
      ),
    ).toBe('In Close and not tagged climbing, or starred');
  });
});

describe('finding people by rules', () => {
  it('Austin or Dallas, not texted in 60 days', () => {
    const add = (firstName: string, city?: string) => m.createPerson(db, { firstName, city });
    const ann = add('Ann', 'austin');
    const bob = add('Bob', 'Dallas');
    const cat = add('Cat', 'Austin');
    add('Dan', 'Boston');
    m.logTouch(db, { kind: 'text', personIds: [ann], occurredAt: ago(90) });
    m.logTouch(db, { kind: 'text', personIds: [cat], occurredAt: ago(5) });
    // A call isn't a text.
    m.logTouch(db, { kind: 'call', personIds: [bob], occurredAt: ago(2) });
    const cities = [r('city', 'is', 'Austin'), r('city', 'is', 'Dallas')];
    expect(find('all', cities, [r('touch', 'notin', 'text:60')])).toEqual(['Ann', 'Bob']);
    expect(find('all', cities, [r('touch', 'notin', 'any:60')])).toEqual(['Ann']);
    expect(find('all', [r('touch', 'never', 'text')])).toEqual(['Bob', 'Dan']);
    expect(find('all', [r('touch', 'in', 'text:60')])).toEqual(['Cat']);
    // Any group: (in Boston) or (in Austin and texted lately).
    expect(
      find(
        'any',
        [r('city', 'is', 'Boston')],
        [r('city', 'is', 'Austin'), r('touch', 'in', 'text:60')],
      ),
    ).toEqual(['Cat', 'Dan']);
  });

  it('"not" includes people with nothing filled in', () => {
    m.createPerson(db, { firstName: 'Ann', city: 'Austin' });
    m.createPerson(db, { firstName: 'Bob' });
    expect(find('all', [r('city', 'not', 'Austin')])).toEqual(['Bob']);
    expect(find('all', [r('city', 'empty')])).toEqual(['Bob']);
    expect(find('all', [r('city', 'filled')])).toEqual(['Ann']);
  });

  it('knows about circles, health, birthdays, notes and when they were added', () => {
    const ann = m.createPerson(db, { firstName: 'Ann' });
    const bob = m.createPerson(db, { firstName: 'Bob' });
    db.update(people)
      .set({ circleId: 'cir_inner', createdAt: ago(400) })
      .where(eq(people.id, ann))
      .run();
    const [, month, day] = todayIn().split('-').map(Number) as [number, number, number];
    db.insert(importantDates).values({ personId: bob, kind: 'birthday', month, day }).run();
    m.createNote(db, { personId: bob, body: 'Collects 100%_wool rugs' });

    expect(find('all', [r('health', 'is', 'due')])).toEqual(['Ann']);
    expect(find('all', [r('health', 'not', 'due')])).toEqual(['Bob']);
    expect(find('all', [r('circle', 'is', 'cir_inner')])).toEqual(['Ann']);
    expect(find('all', [r('circle', 'is', 'none')])).toEqual(['Bob']);
    expect(find('all', [r('birthday', 'in', '7')])).toEqual(['Bob']);
    expect(find('all', [r('has', 'not', 'birthday')])).toEqual(['Ann']);
    expect(find('all', [r('mentions', 'is', 'rugs')])).toEqual(['Bob']);
    expect(find('all', [r('added', 'notin', '30')])).toEqual(['Ann']);
  });

  it('compares custom fields by their kind', () => {
    const ann = m.createPerson(db, { firstName: 'Ann' });
    const bob = m.createPerson(db, { firstName: 'Bob' });
    m.createPerson(db, { firstName: 'Cat' });
    const field = (name: string, kind: string, a: string, b: string, options?: string[]) => {
      const id = createField(db, { name, kind, options });
      setFieldValue(db, ann, id, a);
      setFieldValue(db, bob, id, b);
      return id;
    };
    const size = field('Size', 'number', '9', '10');
    const met = field('Met on', 'date', '2025-05-01', '2026-05-01');
    const diet = field('Diet', 'choice', 'Vegan', 'Halal', ['Vegan', 'Halal']);
    const kids = field('Kids', 'yesno', 'yes', 'no');
    const school = field('School', 'text', 'Rice: 50%', 'Baylor');
    const own = (op: RuleOp, id: string, text = '') =>
      find('all', [r('custom', op, `${id}:${text}`)]);

    // As numbers: as text, "9" would sort after "10".
    expect(own('atleast', size, '10')).toEqual(['Bob']);
    expect(own('atmost', size, '9.5')).toEqual(['Ann']);
    expect(own('is', size, '9.0')).toEqual(['Ann']);
    expect(own('is', size, 'big')).toEqual([]);
    expect(own('atleast', met, '2026-01-01')).toEqual(['Bob']);
    expect(own('atmost', met, '2025-05-01')).toEqual(['Ann']);
    expect(own('is', diet, 'Vegan')).toEqual(['Ann']);
    expect(own('not', diet, 'Vegan')).toEqual(['Bob', 'Cat']);
    expect(own('is', kids, 'no')).toEqual(['Bob']);
    expect(own('is', school, 'rice: 50%')).toEqual(['Ann']);
    expect(own('is', school, '%')).toEqual(['Ann']);
    expect(own('filled', school)).toEqual(['Ann', 'Bob']);
    expect(own('empty', school)).toEqual(['Cat']);

    db.update(customFields).set({ deletedAt: new Date() }).where(eq(customFields.id, diet)).run();
    expect(own('is', diet, 'Vegan')).toEqual([]);
    expect(own('filled', diet)).toEqual([]);
    expect(parseRules('["all",[["custom","is","no value:"]]]')).toBeNull();
    expect(parseRules(`["all",[["custom","is","${diet}: "]]]`)).toBeNull();
  });

  it('runs every field with every comparison', () => {
    m.createPerson(db, { firstName: 'Ann' });
    for (const field of Object.keys(RULE_FIELDS) as RuleField[]) {
      // Needs a field to exist; it has its own test above.
      if (field === 'custom') continue;
      const base = blankRule(field, 'cir_inner', 'tag_x');
      const ops = Object.keys(opsOf(field)) as RuleOp[];
      const sizes = ops.map(
        (op) => find('all', [{ ...base, op, value: base.value || "O'B%" }]).length,
      );
      // Each comparison has its opposite here, so Ann is in one or the other.
      expect(
        sizes.some((n) => n === 1),
        field,
      ).toBe(true);
      expect(
        sizes.some((n) => n === 0),
        field,
      ).toBe(true);
    }
  });
});
