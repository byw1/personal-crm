/**
 * And/or rules for the People list and smart lists: "in Austin or Dallas, and
 * not texted in 60 days". Rules sit in groups. With `all`, everyone must match
 * every group, by any one rule in it; with `any`, matching one whole group is
 * enough. They travel in the URL as one `rules` value, so a smart list saves
 * them like any other filter. Safe to import from client components; the SQL
 * is in `server/model/people-rules.ts`.
 */

export type RuleOp = 'is' | 'not' | 'filled' | 'empty' | 'in' | 'notin' | 'never';

export interface Rule {
  field: RuleField;
  op: RuleOp;
  /** Text, an id, a number of days, or `kind:days` for a touch. */
  value: string;
}

export interface PeopleRules {
  match: 'all' | 'any';
  groups: Rule[][];
}

type Shape = 'words' | 'circle' | 'tag' | 'choice' | 'flag' | 'touch' | 'days';

export const RULE_FIELDS = {
  city: {
    label: 'City',
    shape: 'words',
    ops: { is: 'is', not: 'is not', filled: 'is filled in', empty: 'is empty' },
  },
  region: {
    label: 'State or region',
    shape: 'words',
    ops: { is: 'is', not: 'is not', filled: 'is filled in', empty: 'is empty' },
  },
  country: {
    label: 'Country',
    shape: 'words',
    ops: { is: 'is', not: 'is not', filled: 'is filled in', empty: 'is empty' },
  },
  touch: {
    label: 'Contact',
    shape: 'touch',
    ops: { notin: 'not in the last', in: 'in the last', never: 'never' },
  },
  circle: { label: 'Circle', shape: 'circle', ops: { is: 'is', not: 'is not' } },
  tag: { label: 'Tag', shape: 'tag', ops: { is: 'is', not: 'is not' } },
  company: {
    label: 'Company',
    shape: 'words',
    ops: { is: 'includes', not: 'doesn’t include', filled: 'is filled in', empty: 'is empty' },
  },
  title: {
    label: 'Job title',
    shape: 'words',
    ops: { is: 'includes', not: 'doesn’t include', filled: 'is filled in', empty: 'is empty' },
  },
  health: { label: 'Check-in', shape: 'choice', ops: { is: 'is', not: 'is not' } },
  starred: { label: 'Starred', shape: 'flag', ops: { is: 'yes', not: 'no' } },
  birthday: {
    label: 'Birthday',
    shape: 'days',
    ops: { in: 'in the next', notin: 'not in the next' },
  },
  added: { label: 'Added', shape: 'days', ops: { in: 'in the last', notin: 'more than' } },
  has: { label: 'On file', shape: 'choice', ops: { is: 'has', not: 'has no' } },
  mentions: {
    label: 'Anything about them',
    shape: 'words',
    ops: { is: 'mentions', not: 'doesn’t mention' },
  },
} as const satisfies Record<
  string,
  { label: string; shape: Shape; ops: Partial<Record<RuleOp, string>> }
>;

export type RuleField = keyof typeof RULE_FIELDS;

export const RULE_CHOICES: Partial<Record<RuleField, Record<string, string>>> = {
  health: { due: 'overdue', soon: 'due soon', ok: 'on track', none: 'not set' },
  has: {
    email: 'email',
    phone: 'phone number',
    birthday: 'birthday',
    note: 'notes',
    reminder: 'open reminders',
  },
};

/** Kinds of touch, as "not ___ in 60 days". */
export const TOUCH_WORDS: Record<string, string> = {
  any: 'in touch',
  text: 'texted',
  call: 'called',
  meet: 'met',
  video: 'video called',
  email: 'emailed',
  social: 'messaged on social',
};

const MAX_GROUPS = 12;
const MAX_IN_GROUP = 12;
const MAX_DAYS = 3650;

export const shapeOf = (f: RuleField): Shape => RULE_FIELDS[f].shape;
export const opsOf = (f: RuleField): Partial<Record<RuleOp, string>> => RULE_FIELDS[f].ops;
export const needsValue = (r: Rule) =>
  r.op !== 'filled' && r.op !== 'empty' && shapeOf(r.field) !== 'flag';

/** A new rule on this field, ready to fill in. */
export function blankRule(field: RuleField, circleId = 'none', tagId = ''): Rule {
  const op = Object.keys(opsOf(field))[0] as RuleOp;
  const value = {
    words: '',
    circle: circleId,
    tag: tagId,
    choice: Object.keys(RULE_CHOICES[field] ?? {})[0] ?? '',
    flag: '',
    touch: 'text:60',
    days: '30',
  }[shapeOf(field)];
  return { field, op, value };
}

export function touchValue(value: string): { kind: string; days: number } {
  const [kind = 'any', days] = value.split(':');
  return { kind, days: Number(days) };
}

const daysOk = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_DAYS;

/** The rule in its one stored form, or null when it isn't filled in or makes no sense. */
function cleanRule(raw: unknown): Rule | null {
  if (!Array.isArray(raw)) return null;
  const [field, op, v] = raw as unknown[];
  if (typeof field !== 'string' || !Object.hasOwn(RULE_FIELDS, field)) return null;
  const rule = { field: field as RuleField, op: op as RuleOp, value: String(v ?? '').trim() };
  if (typeof op !== 'string' || !Object.hasOwn(opsOf(rule.field), op)) return null;
  if (!needsValue(rule)) return { ...rule, value: '' };
  switch (shapeOf(rule.field)) {
    case 'touch': {
      const t = touchValue(rule.value);
      if (!Object.hasOwn(TOUCH_WORDS, t.kind)) return null;
      if (op === 'never') return { ...rule, value: t.kind };
      return daysOk(t.days) ? { ...rule, value: `${t.kind}:${t.days}` } : null;
    }
    case 'days':
      return daysOk(Number(rule.value)) ? { ...rule, value: String(Number(rule.value)) } : null;
    case 'choice':
      return Object.hasOwn(RULE_CHOICES[rule.field] ?? {}, rule.value) ? rule : null;
    default:
      return rule.value ? { ...rule, value: rule.value.slice(0, 100) } : null;
  }
}

/** Read rules from a URL value. Unfinished rules and empty groups drop out. */
export function parseRules(raw: string | undefined): PeopleRules | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const [match, ...rest] = data as unknown[];
  const groups = rest
    .slice(0, MAX_GROUPS)
    .map((g) =>
      Array.isArray(g) ? g.slice(0, MAX_IN_GROUP).flatMap((r) => cleanRule(r) ?? []) : [],
    )
    .filter((g) => g.length);
  return groups.length ? { match: match === 'any' ? 'any' : 'all', groups } : null;
}

/** `["all",[["city","is","Austin"],["city","is","Dallas"]],[["touch","notin","text:60"]]]` */
export function encodeRules(rules: PeopleRules): string {
  const raw = JSON.stringify([
    rules.match,
    ...rules.groups.map((g) => g.map((r) => [r.field, r.op, r.value])),
  ]);
  const clean = parseRules(raw);
  if (!clean) return '';
  return JSON.stringify([
    clean.match,
    ...clean.groups.map((g) => g.map((r) => [r.field, r.op, r.value])),
  ]);
}

export interface RuleNames {
  circles: { id: string; name: string }[];
  tags: { id: string; name: string }[];
}

const daysText = (n: number | string) => `${n} day${Number(n) === 1 ? '' : 's'}`;

function describeRule(r: Rule, names: RuleNames): string {
  const no = r.op === 'not' ? 'not ' : '';
  const label = RULE_FIELDS[r.field].label.toLowerCase();
  if (r.op === 'filled') return `${label} filled in`;
  if (r.op === 'empty') return `no ${label}`;
  switch (r.field) {
    case 'city':
    case 'region':
    case 'country':
      return `${no}in ${r.value}`;
    case 'touch': {
      const t = touchValue(r.value);
      const word = TOUCH_WORDS[t.kind];
      if (r.op === 'never') return `never ${word}`;
      return r.op === 'in'
        ? `${word} in the last ${daysText(t.days)}`
        : `not ${word} in ${daysText(t.days)}`;
    }
    case 'circle':
      return r.value === 'none'
        ? `${r.op === 'not' ? 'in a' : 'in no'} circle`
        : `${no}in ${names.circles.find((c) => c.id === r.value)?.name ?? 'a deleted circle'}`;
    case 'tag':
      return `${no}tagged ${names.tags.find((t) => t.id === r.value)?.name ?? 'a deleted tag'}`;
    case 'company':
      return `${no}at ${r.value}`;
    case 'title':
      return `${no}titled ${r.value}`;
    case 'health':
      return r.value === 'none'
        ? `${r.op === 'not' ? 'with a' : 'no'} check-in rhythm`
        : `${no}${RULE_CHOICES.health![r.value]}`;
    case 'starred':
      return `${no}starred`;
    case 'birthday':
      return `birthday ${r.op === 'in' ? '' : 'not '}in the next ${daysText(r.value)}`;
    case 'added':
      return r.op === 'in'
        ? `added in the last ${daysText(r.value)}`
        : `added more than ${daysText(r.value)} ago`;
    case 'has':
      return `${r.op === 'not' ? 'no' : 'has'} ${RULE_CHOICES.has![r.value]}`;
    case 'mentions':
      return `${r.op === 'not' ? 'no mention of' : 'mentions'} “${r.value}”`;
  }
}

/** "in Austin or in Dallas, and not texted in 60 days" */
export function describeRules(rules: PeopleRules, names: RuleNames): string {
  const [inner, outer] = rules.match === 'all' ? [' or ', ', and '] : [' and ', ', or '];
  const text = rules.groups
    .map((g) => g.map((r) => describeRule(r, names)).join(inner))
    .join(outer);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
