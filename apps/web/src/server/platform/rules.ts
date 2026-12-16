import { z } from 'zod';
import {
  and,
  asc,
  companies,
  eq,
  events,
  gt,
  notes,
  people,
  personTags,
  positions,
  reminders,
  rules,
  sql,
  tags,
  touches,
  type Database,
} from '@crm/db';
import { addDays, fullName, todayIn } from '@crm/core/shared';
import * as m from '../model/mutations';
import { createNotification } from '../notify/engine';
import { loadNotifySettings } from '../notify/settings';
import { EVENT_TYPES, isEventType, latestEventSeq, type EventRow } from './events';

/**
 * Rules: "when <event>, if <conditions>, then <actions>". They run in the
 * background a few seconds after the change (server/platform/runner.ts), so
 * they never slow a page down, and they catch changes from anywhere: pages,
 * the API, imports, the Mac app.
 *
 * A rule's own changes are events too, so one rule can start another. That
 * chain stops at three steps (`events.depth`), so two rules that undo each
 * other can't loop forever.
 */

export const MAX_DEPTH = 3;

const text = (max: number) => z.string().trim().min(1).max(max);

export const conditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hasTag'), tag: text(60) }),
  z.object({ kind: z.literal('notTag'), tag: text(60) }),
  z.object({ kind: z.literal('inCircle'), circleId: text(40) }),
  z.object({ kind: z.literal('noCircle') }),
  z.object({ kind: z.literal('companyContains'), text: text(80) }),
  z.object({
    kind: z.literal('touchKind'),
    touchKind: z.enum(['call', 'text', 'meet', 'video', 'email', 'social', 'other']),
  }),
  z.object({ kind: z.literal('textContains'), text: text(80) }),
  z.object({ kind: z.literal('tagIs'), tag: text(60) }),
  z.object({ kind: z.literal('addedFrom'), source: text(40) }),
]);

export const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('addTag'), tag: text(60) }),
  z.object({ kind: z.literal('removeTag'), tag: text(60) }),
  z.object({ kind: z.literal('setCircle'), circleId: text(40) }),
  z.object({
    kind: z.literal('addReminder'),
    title: text(200),
    inDays: z.coerce.number().int().min(0).max(3650),
  }),
  z.object({ kind: z.literal('addTalkingPoint'), text: text(300) }),
  z.object({ kind: z.literal('star') }),
  z.object({ kind: z.literal('setCadence'), days: z.coerce.number().int().min(0).max(3650) }),
  z.object({ kind: z.literal('notify'), text: text(200) }),
]);

export type Condition = z.infer<typeof conditionSchema>;
export type Action = z.infer<typeof actionSchema>;

export const ruleSchema = z.object({
  name: z.string().trim().max(120).optional(),
  trigger: z.string().refine(isEventType, 'Pick when the rule runs.'),
  conditions: z.array(conditionSchema).max(10).default([]),
  actions: z.array(actionSchema).min(1, 'Add at least one thing to do.').max(10),
  enabled: z.boolean().optional(),
});

export type RuleInput = z.input<typeof ruleSchema>;

export interface RuleInfo {
  id: string;
  name: string;
  trigger: string;
  conditions: Condition[];
  actions: Action[];
  enabled: boolean;
  runCount: number;
  lastRunAt: Date | null;
  lastError: string | null;
}

/** Which conditions make sense for which trigger. */
export const CONDITIONS_FOR: Record<string, Condition['kind'][]> = {
  'person.created': ['hasTag', 'notTag', 'inCircle', 'noCircle', 'companyContains', 'addedFrom'],
  'touch.logged': [
    'touchKind',
    'textContains',
    'hasTag',
    'notTag',
    'inCircle',
    'noCircle',
    'companyContains',
  ],
  'note.created': ['textContains', 'hasTag', 'notTag', 'inCircle', 'noCircle', 'companyContains'],
  'tag.added': ['tagIs', 'hasTag', 'notTag', 'inCircle', 'noCircle', 'companyContains'],
  'reminder.created': ['textContains', 'hasTag', 'notTag', 'inCircle', 'noCircle'],
  'reminder.completed': ['textContains', 'hasTag', 'notTag', 'inCircle', 'noCircle'],
  'person.deleted': [],
  'person.restored': ['hasTag', 'notTag', 'inCircle', 'noCircle'],
};

function describeError(err: z.ZodError): string {
  const first = err.issues[0];
  if (!first) return 'That rule isn’t complete.';
  if (first.path[0] === 'actions' && first.code === 'too_small') return first.message;
  if (first.path[0] === 'trigger') return 'Pick when the rule runs.';
  return 'Fill in every box in the rule.';
}

export function parseRule(input: unknown) {
  const parsed = ruleSchema.safeParse(input);
  if (!parsed.success) throw new m.InputError(describeError(parsed.error));
  const r = parsed.data;
  const allowed = CONDITIONS_FOR[r.trigger] ?? [];
  const wrong = r.conditions.find((c) => !allowed.includes(c.kind));
  if (wrong) throw new m.InputError('One of the “if” lines doesn’t fit that trigger.');
  return r;
}

export function defaultRuleName(trigger: string, actions: Action[]): string {
  const when = EVENT_TYPES.find((e) => e.type === trigger)?.label ?? trigger;
  const first = actions[0];
  const what = !first
    ? ''
    : first.kind === 'addReminder'
      ? `remind me in ${first.inDays} day${first.inDays === 1 ? '' : 's'}`
      : first.kind === 'addTag'
        ? `tag “${first.tag}”`
        : first.kind === 'star'
          ? 'star them'
          : first.kind === 'notify'
            ? 'notify me'
            : first.kind === 'setCircle'
              ? 'move them to a circle'
              : first.kind === 'removeTag'
                ? `untag “${first.tag}”`
                : first.kind === 'setCadence'
                  ? 'change their cadence'
                  : 'add a talking point';
  return `${when} → ${what}`;
}

export function createRule(db: Database, input: unknown): string {
  const r = parseRule(input);
  return db
    .insert(rules)
    .values({
      name: r.name || defaultRuleName(r.trigger, r.actions),
      trigger: r.trigger,
      conditions: r.conditions,
      actions: r.actions,
      enabled: r.enabled ?? true,
    })
    .returning({ id: rules.id })
    .get().id;
}

export function updateRule(db: Database, id: string, input: unknown): void {
  const r = parseRule(input);
  db.update(rules)
    .set({
      name: r.name || defaultRuleName(r.trigger, r.actions),
      trigger: r.trigger,
      conditions: r.conditions,
      actions: r.actions,
      ...(r.enabled !== undefined ? { enabled: r.enabled } : {}),
      lastError: null,
    })
    .where(eq(rules.id, id))
    .run();
}

export function setRuleEnabled(db: Database, id: string, enabled: boolean): void {
  db.update(rules).set({ enabled }).where(eq(rules.id, id)).run();
}

export function deleteRule(db: Database, id: string): void {
  db.delete(rules).where(eq(rules.id, id)).run();
}

export function listRules(db: Database): RuleInfo[] {
  return db
    .select()
    .from(rules)
    .orderBy(asc(rules.createdAt))
    .all()
    .map((r) => ({
      id: r.id,
      name: r.name,
      trigger: r.trigger,
      conditions: r.conditions as Condition[],
      actions: r.actions as Action[],
      enabled: r.enabled,
      runCount: r.runCount,
      lastRunAt: r.lastRunAt,
      lastError: r.lastError,
    }));
}

// ─── Running ──────────────────────────────────────────────────────────────────

interface Context {
  personId: string;
  person: { firstName: string; lastName: string | null; source: string; circleId: string | null };
  tagNames: Set<string>;
  company: string;
  touchKind: string | null;
  /** The note body, touch body or reminder title. */
  text: string;
  /** For tag.added: the tag just added. */
  addedTag: string | null;
}

function loadContext(db: Database, e: EventRow): Context | null {
  if (!e.personId) return null;
  const p = db.select().from(people).where(eq(people.id, e.personId)).get();
  if (!p || p.deletedAt) {
    if (e.type !== 'person.deleted' || !p) return null;
  }
  const tagNames = new Set(
    db
      .select({ name: tags.name })
      .from(personTags)
      .innerJoin(tags, eq(tags.id, personTags.tagId))
      .where(eq(personTags.personId, p.id))
      .all()
      .map((t) => t.name.toLowerCase()),
  );
  const company = db
    .select({ name: companies.name })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(eq(positions.personId, p.id))
    .all()
    .map((c) => c.name)
    .join(' ');
  let touchKind: string | null = null;
  let body = '';
  let addedTag: string | null = null;
  if (e.subjectId) {
    if (e.type === 'touch.logged') {
      const t = db.select().from(touches).where(eq(touches.id, e.subjectId)).get();
      touchKind = t?.kind ?? null;
      body = t?.body ?? '';
    } else if (e.type === 'note.created') {
      body = db.select().from(notes).where(eq(notes.id, e.subjectId)).get()?.body ?? '';
    } else if (e.type.startsWith('reminder.')) {
      body = db.select().from(reminders).where(eq(reminders.id, e.subjectId)).get()?.title ?? '';
    } else if (e.type === 'tag.added') {
      addedTag = db.select().from(tags).where(eq(tags.id, e.subjectId)).get()?.name ?? null;
    }
  }
  return {
    personId: p.id,
    person: p,
    tagNames,
    company,
    touchKind,
    text: body,
    addedTag,
  };
}

export function conditionHolds(c: Condition, ctx: Context): boolean {
  const lc = (s: string) => s.toLowerCase();
  switch (c.kind) {
    case 'hasTag':
      return ctx.tagNames.has(lc(c.tag));
    case 'notTag':
      return !ctx.tagNames.has(lc(c.tag));
    case 'inCircle':
      return ctx.person.circleId === c.circleId;
    case 'noCircle':
      return !ctx.person.circleId;
    case 'companyContains':
      return lc(ctx.company).includes(lc(c.text));
    case 'touchKind':
      return ctx.touchKind === c.touchKind;
    case 'textContains':
      return lc(ctx.text).includes(lc(c.text));
    case 'tagIs':
      return !!ctx.addedTag && lc(ctx.addedTag) === lc(c.tag);
    case 'addedFrom': {
      // `import` matches `import:vcard`, `import:csv`…
      const src = lc(ctx.person.source);
      return src === lc(c.source) || src.startsWith(`${lc(c.source)}:`);
    }
  }
}

/** `{first}`, `{name}` in a reminder title or talking point. */
export function fill(template: string, ctx: Context): string {
  return template
    .replace(/\{first\}/gi, ctx.person.firstName)
    .replace(/\{name\}/gi, fullName(ctx.person));
}

function runAction(db: Database, a: Action, ctx: Context, now: Date): void {
  const id = ctx.personId;
  switch (a.kind) {
    case 'addTag':
      m.addPersonTags(db, [id], [a.tag]);
      return;
    case 'removeTag': {
      const tag = db
        .select({ id: tags.id })
        .from(tags)
        .where(sql`${tags.name} = ${a.tag} collate nocase`)
        .get();
      if (tag) {
        db.delete(personTags)
          .where(and(eq(personTags.personId, id), eq(personTags.tagId, tag.id)))
          .run();
      }
      return;
    }
    case 'setCircle':
      m.setPersonCircle(db, id, a.circleId);
      return;
    case 'addReminder':
      m.addReminder(db, {
        personId: id,
        title: fill(a.title, ctx),
        dueOn: addDays(todayIn(undefined, now), a.inDays),
      });
      return;
    case 'addTalkingPoint':
      m.addTalkingPoint(db, id, fill(a.text, ctx));
      return;
    case 'star':
      m.updatePerson(db, id, { starred: true });
      return;
    case 'setCadence':
      m.updatePerson(db, id, { cadenceDays: a.days });
      return;
    case 'notify':
      createNotification(db, loadNotifySettings(db), {
        kind: 'reminder',
        title: fullName(ctx.person),
        body: fill(a.text, ctx),
        url: `/people/${id}`,
        dedupeKey: null,
        now,
      });
      return;
  }
}

/**
 * Run every enabled rule for this event. Changes a rule makes are recorded
 * as events one step deeper, so the chain stops at `MAX_DEPTH`.
 */
export function runRulesForEvent(db: Database, e: EventRow, now = new Date()): number {
  if (e.depth >= MAX_DEPTH) return 0;
  const matching = db
    .select()
    .from(rules)
    .where(and(eq(rules.enabled, true), eq(rules.trigger, e.type)))
    .orderBy(asc(rules.createdAt))
    .all();
  if (!matching.length) return 0;
  let ran = 0;
  for (const rule of matching) {
    const ctx = loadContext(db, e);
    if (!ctx) break;
    const conditions = rule.conditions as Condition[];
    if (!conditions.every((c) => conditionHolds(c, ctx))) continue;
    const before = latestEventSeq(db);
    try {
      db.transaction((tx) => {
        const t = tx as unknown as Database;
        for (const a of rule.actions as Action[]) runAction(t, a, ctx, now);
      });
      db.update(rules)
        .set({ runCount: sql`${rules.runCount} + 1`, lastRunAt: now, lastError: null })
        .where(eq(rules.id, rule.id))
        .run();
      ran++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      db.update(rules)
        .set({ lastError: message.slice(0, 300), lastRunAt: now })
        .where(eq(rules.id, rule.id))
        .run();
    }
    db.update(events)
      .set({ depth: e.depth + 1 })
      .where(gt(events.seq, before))
      .run();
  }
  return ran;
}

// ─── Templates ────────────────────────────────────────────────────────────────

export interface RuleTemplate {
  id: string;
  title: string;
  help: string;
  rule: {
    trigger: string;
    conditions: Condition[];
    actions: Action[];
  };
}

/** One-tap starting points on the Rules page. */
export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    id: 'follow-up-new',
    title: 'Follow up after meeting someone new',
    help: 'When you add someone, remind you to follow up in 3 days.',
    rule: {
      trigger: 'person.created',
      conditions: [],
      actions: [{ kind: 'addReminder', title: 'Follow up with {first}', inDays: 3 }],
    },
  },
  {
    id: 'after-meet',
    title: 'Send a thank-you after meeting in person',
    help: 'When you log a meeting, remind you the next day to send a note.',
    rule: {
      trigger: 'touch.logged',
      conditions: [{ kind: 'touchKind', touchKind: 'meet' }],
      actions: [{ kind: 'addReminder', title: 'Send {first} a thank-you', inDays: 1 }],
    },
  },
  {
    id: 'intro-note',
    title: 'Don’t forget promised intros',
    help: 'When a note mentions “intro”, remind you in 2 days to make it.',
    rule: {
      trigger: 'note.created',
      conditions: [{ kind: 'textContains', text: 'intro' }],
      actions: [{ kind: 'addReminder', title: 'Make the intro you promised {first}', inDays: 2 }],
    },
  },
  {
    id: 'vip-star',
    title: 'Star and keep close anyone tagged VIP',
    help: 'When you tag someone “VIP”, star them and check in every 30 days.',
    rule: {
      trigger: 'tag.added',
      conditions: [{ kind: 'tagIs', tag: 'VIP' }],
      actions: [{ kind: 'star' }, { kind: 'setCadence', days: 30 }],
    },
  },
  {
    id: 'captured-tag',
    title: 'Tag people captured from the browser or phone',
    help: 'Anyone added by quick capture, the extension or the Shortcut gets “to sort”.',
    rule: {
      trigger: 'person.created',
      conditions: [{ kind: 'addedFrom', source: 'capture' }],
      actions: [{ kind: 'addTag', tag: 'to sort' }],
    },
  },
];
