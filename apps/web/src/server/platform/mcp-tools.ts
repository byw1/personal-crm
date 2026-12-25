import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  notes,
  outbox,
  people,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import {
  addDays,
  fullName,
  parseDay,
  todayIn,
  type ActCommand,
  type ActTarget,
} from '@crm/core/shared';
import * as m from '../model/mutations';
import { describeAct, resolveTarget, runAct } from '../model/act';
import { cleanupFindings } from '../model/cleanup';
import { meetingsToDebrief } from '../model/debrief';
import { duplicateCandidates } from '../model/duplicates';
import { followUpQueue } from '../model/intake';
import {
  defaultLoopDay,
  listOpenLoops,
  remindLoop,
  reopenLoop,
  resolveLoop,
  saveLoops,
  scanOpenLoops,
} from '../model/loops';
import { searchByTerms } from '../model/meaning';
import { waitingOnYou } from '../model/messages';
import { saveDraft, textHandleFor } from '../model/outbox';
import { approvePlan, buildPlan, dayName, savedPlan, savePlan, type WeekPlan } from '../model/plan';
import { filterPeople } from '../model/people-filter';
import { upcomingDates } from '../model/today';
import { canUndo, rememberUndo, runUndo } from '../undo';
import { peopleJson, remindersJson } from './data';
import * as ops from './ops';
import { isVisibleNote, isVisiblePerson, isVisibleTouch } from './private';

/**
 * The tools that let Claude do the daily work, not just look things up: plan
 * the week, draft texts, close open loops, tidy up and change many people at
 * once. The basic ones (find, add, log) are in mcp.ts.
 *
 * Two rules hold for every tool here:
 *  - Nothing is ever sent. Texts are saved as drafts, and each one still
 *    waits for a tap on Send in the CRM. There is no tool that sends.
 *  - Nobody a key may not see gets out. Pages don't hide private people, so
 *    anything read through page code is filtered with `isVisiblePerson`.
 */

export type Args = Record<string, unknown>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  write: boolean;
  /** Can't be undone, so assistants should ask first. */
  destructive?: boolean;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  run: (db: Database, args: Args) => unknown;
}

export const s = (description: string) => ({ type: 'string', description });
export const n = (description: string) => ({ type: 'integer', description });
export const words = (description: string) => ({
  type: 'array',
  items: { type: 'string' },
  description,
});
export const who = s('Who: a person id (per_…), full name, email or phone.');

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(ops.str).filter(Boolean);
const plain = (body: string) => body.replace(/@\[([^\]\n]+)\]\([^)]+\)/g, '$1');
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A day in the future, or a sentence saying what to fix. */
function futureDay(v: unknown, name: string, today = todayIn()): string {
  const day = ops.str(v);
  if (!parseDay(day)) throw new m.InputError(`${name} is a day like 2026-12-31.`);
  if (day <= today) throw new m.InputError(`${name} has to be after today (${today}).`);
  return day;
}

// ─── Finding people by several things at once ────────────────────────────────

export const FILTER_PROPERTIES = {
  roles: words(
    'Any of these in their job title, summary or tags. Include variants: "founder", "co-founder", "CEO".',
  ),
  places: words(
    'Any of these as their city, region or country. Include variants: "New York", "NYC".',
  ),
  companies: words('Works at any of these.'),
  mentions: words(
    'Any of these words in their notes or profile. Include synonyms: "climbing", "bouldering".',
  ),
  not_in_touch_days: n('Not in touch for at least this many days (includes never).'),
  in_touch_within_days: n('In touch in the last this many days.'),
  never_in_touch: {
    type: 'boolean',
    description: 'Only people you have never been in touch with.',
  },
  starred: { type: 'boolean' },
};

/** Ids matching the wider filters, or null when none were given. */
export function filteredIds(db: Database, a: Args): string[] | null {
  const f = {
    keywords: list(a.mentions),
    roles: list(a.roles),
    places: list(a.places),
    companies: list(a.companies),
    tags: list(a.tag),
    circles: list(a.circle),
    starred: typeof a.starred === 'boolean' ? a.starred : null,
    notInTouchForDays: Number(a.not_in_touch_days) > 0 ? Number(a.not_in_touch_days) : null,
    inTouchWithinDays: Number(a.in_touch_within_days) > 0 ? Number(a.in_touch_within_days) : null,
    neverInTouch: a.never_in_touch === true ? true : null,
  };
  const any =
    f.keywords.length ||
    f.roles.length ||
    f.places.length ||
    f.companies.length ||
    f.starred !== null ||
    f.notInTouchForDays ||
    f.inTouchWithinDays ||
    f.neverInTouch;
  if (!any) return null;
  const sort = f.notInTouchForDays ? 'longest_ago' : f.inTouchWithinDays ? 'recent' : 'name';
  return filterPeople(db, { ...f, sort });
}

// ─── The week plan ───────────────────────────────────────────────────────────

/** Someone Claude may be told about: not private, and not in the trash. */
const canShow = (db: Database, id: string) =>
  isVisiblePerson(db, id) &&
  !!db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.id, id), isNull(people.deletedAt)))
    .get();

/** The plan as a key may see it. */
function planJson(db: Database, plan: WeekPlan) {
  const items = plan.items.filter((i) => canShow(db, i.personId));
  const dinner =
    plan.dinner && plan.dinner.people.every((p) => canShow(db, p.personId)) ? plan.dinner : null;
  return {
    days: plan.days.map((day) => ({ day, name: dayName(day) })),
    approved: !!plan.approvedAt,
    people: items.map((i) => ({
      personId: i.personId,
      name: i.name,
      day: i.day,
      why: i.reason,
      text: i.body,
      hasNumber: !!i.to,
      included: i.include,
    })),
    dinner: dinner
      ? {
          day: dinner.day,
          where: dinner.label,
          people: dinner.people.map((p) => ({ id: p.personId, name: p.name })),
          invite: dinner.invite,
          included: dinner.include,
        }
      : null,
    leftForNextWeek: plan.overflow,
    page: '/plan',
  };
}

const currentPlan = (db: Database, today: string): WeekPlan =>
  savedPlan(db, today) ?? buildPlan(db, new Date(), today);

const PLAN_TOOLS: Tool[] = [
  {
    name: 'get_week_plan',
    title: 'Get the week plan',
    description:
      'Who to reach this week, on which day and why, with a drafted text for each, plus a dinner idea. Made from who is due and whose birthday it is.',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => planJson(db, currentPlan(db, todayIn())),
  },
  {
    name: 'update_week_plan',
    title: 'Update the week plan',
    description:
      'Rewrite texts, move people to another day or leave them out. Only what you give changes. Sends nothing. The user sees the result on the Plan page.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        people: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              person: who,
              text: s('The text to send them, in the user’s voice.'),
              day: s('YYYY-MM-DD, one of the plan’s days.'),
              included: { type: 'boolean', description: 'False leaves them out this week.' },
            },
            required: ['person'],
          },
        },
        focus: s('One or two sentences on what matters most this week.'),
        dinner_invite: s('The group invite for the dinner.'),
        include_dinner: { type: 'boolean' },
      },
    },
    run: (db, a) => {
      const today = todayIn();
      const plan = currentPlan(db, today);
      const items = plan.items.map((i) => ({ ...i }));
      for (const raw of Array.isArray(a.people) ? (a.people as Args[]) : []) {
        const id = ops.whoIs(db, ops.str(raw?.person));
        const it = items.find((i) => i.personId === id);
        if (!it) {
          throw new m.InputError(
            `${ops.str(raw?.person)} isn’t in this week’s plan. Use save_text_draft for them instead.`,
          );
        }
        if (raw.text !== undefined) it.body = clip(ops.str(raw.text), 2000);
        if (raw.day !== undefined) {
          const day = ops.str(raw.day);
          if (!plan.days.includes(day)) {
            throw new m.InputError(`day is one of ${plan.days.join(', ')}.`);
          }
          it.day = day;
        }
        if (typeof raw.included === 'boolean') it.include = raw.included;
      }
      let dinner = plan.dinner;
      if (dinner && dinner.people.every((p) => canShow(db, p.personId))) {
        dinner = {
          ...dinner,
          invite: ops.str(a.dinner_invite) ? clip(ops.str(a.dinner_invite), 2000) : dinner.invite,
          include: typeof a.include_dinner === 'boolean' ? a.include_dinner : dinner.include,
        };
      }
      const next: WeekPlan = {
        ...plan,
        items,
        dinner,
        focus: ops.str(a.focus) ? clip(ops.str(a.focus), 600) : plan.focus,
        approvedAt: null,
        ai: true,
      };
      savePlan(db, next);
      return planJson(db, next);
    },
  },
  {
    name: 'approve_week_plan',
    title: 'Approve the week plan',
    description:
      'Save the plan’s texts as drafts for their days and quiet each person until then. Only after the user says yes to the plan. Still sends nothing: each text waits for their tap on Send.',
    write: true,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => {
      const today = todayIn();
      const plan = currentPlan(db, today);
      if (plan.approvedAt) throw new m.InputError('This week’s plan is already approved.');
      // Only what get_week_plan shows. Anyone left out stays due on Today.
      const seen = {
        ...plan,
        items: plan.items.map((i) => ({ ...i, include: i.include && canShow(db, i.personId) })),
        dinner: plan.dinner?.people.every((p) => canShow(db, p.personId)) ? plan.dinner : null,
      };
      const res = approvePlan(db, seen, today);
      return { textsSavedAsDrafts: res.drafts, dinnerReminder: res.dinner, sent: 0, page: '/send' };
    },
  },
];

// ─── Texts, as drafts only ───────────────────────────────────────────────────

const TEXT_TOOLS: Tool[] = [
  {
    name: 'list_text_drafts',
    title: 'List text drafts',
    description: 'Texts written and waiting for the user to send, by day.',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => ({
      drafts: db
        .select({ o: outbox, p: people })
        .from(outbox)
        .innerJoin(people, eq(people.id, outbox.personId))
        .where(eq(outbox.status, 'draft'))
        .orderBy(outbox.planDay)
        .all()
        .filter(({ p }) => canShow(db, p.id))
        .map(({ o, p }) => ({
          id: o.id,
          person: { id: p.id, name: fullName(p) },
          day: o.planDay,
          text: o.body,
        })),
      page: '/send',
    }),
  },
  {
    name: 'save_text_draft',
    title: 'Save a text draft',
    description:
      'Save a text for someone as a draft on the Send page, replacing any draft they already have. It is never sent from here: the user reads it and taps Send.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        person: who,
        text: s('The text, in the user’s voice.'),
        day: s('YYYY-MM-DD it should come up. Default today.'),
      },
      required: ['person', 'text'],
    },
    run: (db, a) => {
      const id = ops.whoIs(db, ops.str(a.person));
      const today = todayIn();
      const day = ops.str(a.day) || today;
      if (!parseDay(day) || day < today) {
        throw new m.InputError(`day is today (${today}) or later, like 2026-12-31.`);
      }
      const draftId = db.transaction((tx) => {
        const t = tx as unknown as Database;
        const old = t
          .select({ id: outbox.id })
          .from(outbox)
          .where(and(eq(outbox.personId, id), eq(outbox.status, 'draft')))
          .all()
          .map((r) => r.id);
        const made = saveDraft(t, {
          personId: id,
          body: ops.str(a.text),
          planDay: day,
          source: 'claude',
        });
        if (old.length) {
          t.update(outbox).set({ status: 'cancelled' }).where(inArray(outbox.id, old)).run();
        }
        return made;
      });
      return {
        id: draftId,
        day,
        sent: false,
        hasNumber: !!textHandleFor(db, id),
        page: day === today ? `/send?person=${id}` : '/send',
      };
    },
  },
  {
    name: 'discard_text_draft',
    title: 'Discard a text draft',
    description: 'Drop a draft by its id. Texts already sent are not affected.',
    write: true,
    inputSchema: { type: 'object', properties: { id: s('Draft id (obx_…).') }, required: ['id'] },
    run: (db, a) => {
      const row = db
        .select()
        .from(outbox)
        .where(and(eq(outbox.id, ops.str(a.id)), eq(outbox.status, 'draft')))
        .get();
      if (!row || !canShow(db, row.personId)) throw new ops.NotFound('No draft with that id.');
      db.update(outbox).set({ status: 'cancelled' }).where(eq(outbox.id, row.id)).run();
      return { discarded: true };
    },
  },
];

// ─── Notes and open loops ────────────────────────────────────────────────────

const allShown = (db: Database, ids: string[]) => ids.every((id) => canShow(db, id));

const noteShown = (db: Database, id: string, personId: string | null) =>
  isVisibleNote(db, id) && (!personId || canShow(db, personId));

const touchShown = (db: Database, id: string) =>
  isVisibleTouch(db, id) && peopleOnTouch(db, id).some((p) => canShow(db, p));

const peopleOnNote = (db: Database, id: string, personId: string | null): string[] => [
  ...(personId ? [personId] : []),
  ...(
    db.$client
      .prepare(
        'select person_id as id from note_mentions where note_id = ? and person_id is not null',
      )
      .all(id) as { id: string }[]
  ).map((r) => r.id),
];

const peopleOnTouch = (db: Database, id: string): string[] =>
  db
    .select({ id: touchPeople.personId })
    .from(touchPeople)
    .where(eq(touchPeople.touchId, id))
    .all()
    .map((r) => r.id);

function loopJson(db: Database) {
  return listOpenLoops(db)
    .filter((l) => !l.person || canShow(db, l.person.id))
    .filter((l) => sourceVisible(db, l.id))
    .map((l) => ({
      id: l.id,
      title: l.title,
      quote: l.quote,
      dueOn: l.dueOn,
      person: l.person ? { id: l.person.id, name: l.person.name } : null,
    }));
}

/** An open loop quotes its note or touch, so it's hidden when that is. */
function sourceVisible(db: Database, loopId: string): boolean {
  const l = db.$client
    .prepare('select source_kind as kind, source_id as id from open_loops where id = ?')
    .get(loopId) as { kind: 'note' | 'touch'; id: string } | undefined;
  if (!l) return false;
  return l.kind === 'note' ? noteShown(db, l.id, null) : touchShown(db, l.id);
}

const LOOP_TOOLS: Tool[] = [
  {
    name: 'recent_notes',
    title: 'Recent notes',
    description:
      'Notes and touch logs written lately, newest first, with their ids. Read these to find promises, news and things to follow up.',
    write: false,
    inputSchema: {
      type: 'object',
      properties: { days: n('Default 14, at most 365.'), limit: n('Default 50, at most 200.') },
    },
    run: (db, a) => {
      const days = Math.min(Number(a.days) || 14, 365);
      const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 200);
      const since = new Date(Date.now() - days * 864e5);
      const name = (id: string) => {
        const p = db.select().from(people).where(eq(people.id, id)).get();
        return p && !p.deletedAt ? [{ id, name: fullName(p) }] : [];
      };
      const fromNotes = db
        .select()
        .from(notes)
        .where(and(isNull(notes.deletedAt), gt(notes.createdAt, since)))
        .orderBy(desc(notes.createdAt))
        .limit(limit)
        .all()
        .map((x) => ({
          id: x.id,
          kind: 'note',
          at: x.createdAt,
          body: x.body,
          personId: x.personId,
          ids: [...new Set(peopleOnNote(db, x.id, x.personId))],
        }));
      const fromTouches = db
        .select()
        .from(touches)
        .where(and(isNull(touches.deletedAt), gt(touches.occurredAt, since)))
        .orderBy(desc(touches.occurredAt))
        .limit(limit)
        .all()
        .filter((x) => x.body)
        .map((x) => ({
          id: x.id,
          kind: x.kind as string,
          at: x.occurredAt,
          body: x.body!,
          personId: null,
          ids: peopleOnTouch(db, x.id),
        }));
      return {
        entries: [...fromNotes, ...fromTouches]
          .filter((e) =>
            e.kind === 'note' ? noteShown(db, e.id, e.personId) : touchShown(db, e.id),
          )
          .sort((x, y) => +y.at - +x.at)
          .slice(0, limit)
          .map((e) => ({
            id: e.id,
            kind: e.kind,
            at: e.at.toISOString(),
            people: e.ids.flatMap(name),
            text: clip(plain(e.body), 2000),
          })),
      };
    },
  },
  {
    name: 'search_notes',
    title: 'Search notes by meaning',
    description:
      'Find notes and touch logs mentioning any of several words. Give 5 to 25 words a matching note might use, with synonyms ("quit", "new job", "interviewing", "laid off"), then keep only the results that answer the question.',
    write: false,
    inputSchema: {
      type: 'object',
      properties: {
        words: words('Words or two-word phrases.'),
        limit: n('Default 30, at most 60.'),
      },
      required: ['words'],
    },
    run: (db, a) => {
      const terms = list(a.words)
        .map((w) => w.replace(/["*]/g, '').slice(0, 60))
        .filter(Boolean);
      if (!terms.length) throw new m.InputError('Give some words to look for.');
      const limit = Math.min(Math.max(Number(a.limit) || 30, 1), 60);
      return {
        results: searchByTerms(db, terms.slice(0, 40), limit)
          .filter((h) => (h.kind === 'note' ? noteShown(db, h.id, null) : touchShown(db, h.id)))
          .map((h) => ({
            id: h.id,
            kind: h.kind,
            at: h.at.toISOString(),
            people: h.people,
            text: clip(h.text, 1500),
          })),
      };
    },
  },
  {
    name: 'list_open_loops',
    title: 'List open loops',
    description:
      'Promises found in notes that the user hasn’t dealt with yet ("I’ll send her the deck").',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => ({ openLoops: loopJson(db) }),
  },
  {
    name: 'add_open_loop',
    title: 'Add an open loop',
    description:
      'Record a promise the user made in a note or touch log and hasn’t kept yet. Only the user’s own to-dos, never what the other person will do. The same one is never added twice.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        source_id: s('The note or touch it is in (note_… or tch_…), from recent_notes.'),
        title: s('The task in under 10 words, starting with a verb: "Send Sarah the deck".'),
        quote: s('The words it came from, copied exactly.'),
        due_on: s('YYYY-MM-DD if a day was promised.'),
      },
      required: ['source_id', 'title', 'quote'],
    },
    run: (db, a) => {
      const id = ops.str(a.source_id);
      const title = ops.str(a.title).replace(/[.!]$/, '');
      if (!title) throw new m.InputError('Say what was promised.');
      const note = db
        .select()
        .from(notes)
        .where(and(eq(notes.id, id), isNull(notes.deletedAt)))
        .get();
      const touch = note
        ? undefined
        : db
            .select()
            .from(touches)
            .where(and(eq(touches.id, id), isNull(touches.deletedAt)))
            .get();
      const ids = note ? peopleOnNote(db, id, note.personId) : touch ? peopleOnTouch(db, id) : [];
      const shown = note ? noteShown(db, id, note.personId) : !!touch && touchShown(db, id);
      if (!shown) {
        throw new ops.NotFound('No note or touch with that id.');
      }
      const added = saveLoops(db, [
        {
          sourceKind: note ? 'note' : 'touch',
          sourceId: id,
          personId: note?.personId ?? ids[0] ?? null,
          title: title.slice(0, 160),
          quote: ops.str(a.quote) || title,
          dueOn: ops.str(a.due_on) ? futureDay(a.due_on, 'due_on') : null,
          foundBy: 'ai',
        },
      ]);
      return { added: added > 0, alreadyKnown: added === 0 };
    },
  },
  {
    name: 'close_open_loop',
    title: 'Close an open loop',
    description: 'Turn a loop into a reminder, mark it done, or say it isn’t a promise.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: s('Open loop id (loop_…).'),
        action: { type: 'string', enum: ['remind', 'done', 'not_a_promise'] },
        due_on: s('For remind: YYYY-MM-DD. Default the promised day, or three days out.'),
      },
      required: ['id', 'action'],
    },
    run: (db, a) => {
      const id = ops.str(a.id);
      const loop = loopJson(db).find((l) => l.id === id);
      if (!loop) throw new ops.NotFound('No open loop with that id.');
      const undo = () => rememberUndo(() => reopenLoop(db, id), ['/']);
      const action = ops.str(a.action);
      if (action === 'remind') {
        const today = todayIn();
        const day = ops.str(a.due_on) || defaultLoopDay(loop, today);
        if (!parseDay(day) || day < today) {
          throw new m.InputError('due_on is today or later, like 2026-12-31.');
        }
        const reminderId = remindLoop(db, id, day);
        return { reminder: remindersJson(db, { ids: [reminderId] })[0], undo: undo() };
      }
      if (action !== 'done' && action !== 'not_a_promise') {
        throw new m.InputError('action is remind, done or not_a_promise.');
      }
      resolveLoop(db, id, action === 'done' ? 'done' : 'dismissed');
      return { closed: true, undo: undo() };
    },
  },
  {
    name: 'scan_open_loops',
    title: 'Scan for open loops',
    description: 'Run the built-in rules over notes written since the last scan.',
    write: true,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => {
      scanOpenLoops(db, new Date(), todayIn());
      return { openLoops: loopJson(db) };
    },
  },
];

// ─── What needs attention ────────────────────────────────────────────────────

const ATTENTION_TOOLS: Tool[] = [
  {
    name: 'waiting_on_you',
    title: 'Who is waiting on you',
    description: 'People whose last message or missed call the user hasn’t answered.',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => ({
      waiting: waitingOnYou(db, new Date(), { limit: 100 })
        .filter((w) => canShow(db, w.personId))
        .map((w) => ({
          person: { id: w.personId, name: w.name },
          at: w.at.toISOString(),
          kind: w.kind,
          preview: w.preview,
        })),
    }),
  },
  {
    name: 'upcoming_dates',
    title: 'Upcoming dates',
    description: 'Birthdays, anniversaries and other yearly dates coming up.',
    write: false,
    inputSchema: { type: 'object', properties: { days: n('How far ahead. Default 30.') } },
    run: (db, a) => ({
      dates: upcomingDates(db, todayIn(), Math.min(Math.max(Number(a.days) || 30, 0), 366))
        .filter((d) => canShow(db, d.person.id))
        .map((d) => ({
          person: { id: d.person.id, name: d.person.name },
          kind: d.kind,
          label: d.label,
          daysAway: d.daysAway,
          turning: d.kind === 'birthday' && d.year ? d.nextYear - d.year : null,
        })),
    }),
  },
  {
    name: 'meetings_to_debrief',
    title: 'Meetings to debrief',
    description:
      'Recent meetings with no notes yet, and meeting transcripts waiting to be sorted (with their text).',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => ({
      meetings: meetingsToDebrief(db)
        .filter((x) =>
          allShown(
            db,
            x.people.map((p) => p.id),
          ),
        )
        .map((x) => ({
          id: x.id,
          kind: x.kind,
          title: x.title,
          start: x.start,
          people: x.people,
          transcript: x.text ? clip(x.text, 60_000) : null,
          page: `/debrief?meeting=${x.id}`,
        })),
    }),
  },
  {
    name: 'follow_ups_due',
    title: 'Follow-ups due',
    description:
      'Steps of follow-up sequences with people the user just met (thank-you, check-in, coffee), with a template draft. After saving a better draft with save_text_draft, leave the step open: the user ticks it when they send.',
    write: false,
    inputSchema: {
      type: 'object',
      properties: { ahead_days: n('Also those coming up. Default 3.') },
    },
    run: (db, a) => ({
      followUps: followUpQueue(db, todayIn(), { aheadDays: Math.max(Number(a.ahead_days ?? 3), 0) })
        .filter((f) => canShow(db, f.person.id))
        .map((f) => ({
          reminderId: f.reminderId,
          person: { id: f.person.id, name: f.person.name },
          step: f.stepLabel,
          dueOn: f.dueOn,
          metAt: f.event?.name ?? null,
          draft: f.draft,
        })),
    }),
  },
];

// ─── Tidying up ──────────────────────────────────────────────────────────────

const TIDY_TOOLS: Tool[] = [
  {
    name: 'find_things_to_tidy',
    title: 'Find things to tidy',
    description:
      'People who are probably in twice, people never contacted in two years, and one-off reminders over 90 days late. Changes nothing.',
    write: false,
    inputSchema: { type: 'object', properties: {} },
    run: (db) => {
      const found = cleanupFindings(db, new Date(), todayIn());
      return {
        duplicates: duplicateCandidates(db)
          .filter((d) => allShown(db, [d.a, d.b]))
          .slice(0, 100)
          .map((d) => ({
            keep: { id: d.people[0].id, name: d.people[0].name, details: d.people[0].details },
            drop: { id: d.people[1].id, name: d.people[1].name, details: d.people[1].details },
            sure: found.duplicates.some(
              (x) =>
                (x.keepId === d.a && x.dropId === d.b) || (x.keepId === d.b && x.dropId === d.a),
            ),
          })),
        neverInTouch: found.stalePeople.filter((p) => canShow(db, p.id)).slice(0, 200),
        oldReminders: remindersJson(db, { ids: found.staleReminders.map((r) => r.id) }),
      };
    },
  },
  {
    name: 'merge_people',
    title: 'Merge two people',
    description:
      'Join two records of the same person into one. Notes, touches, reminders and contact details move to the one you keep. This can’t be undone: show the user both records and get a yes for this pair first.',
    write: true,
    destructive: true,
    inputSchema: {
      type: 'object',
      properties: {
        keep_id: s('The person id to keep (per_…).'),
        drop_id: s('The person id to fold into it (per_…).'),
      },
      required: ['keep_id', 'drop_id'],
    },
    run: (db, a) => {
      // Ids only: a name could match either record.
      const [keep, drop] = [ops.str(a.keep_id), ops.str(a.drop_id)];
      if (!/^per_/.test(keep) || !/^per_/.test(drop)) {
        throw new m.InputError('Use the two person ids (per_…), not names.');
      }
      ops.whoIs(db, keep);
      ops.whoIs(db, drop);
      m.mergePeople(db, keep, drop);
      return ops.personDetail(db, keep);
    },
  },
  {
    name: 'not_duplicates',
    title: 'Not the same person',
    description: 'Say two people aren’t duplicates, so they stop being suggested.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { a: s('Person id.'), b: s('Person id.') },
      required: ['a', 'b'],
    },
    run: (db, a) => {
      m.dismissDuplicate(db, ops.whoIs(db, ops.str(a.a)), ops.whoIs(db, ops.str(a.b)));
      return { dismissed: true };
    },
  },
];

// ─── Many people at once ─────────────────────────────────────────────────────

const VERBS = [
  'snooze',
  'unsnooze',
  'tag',
  'untag',
  'circle',
  'cadence',
  'archive',
  'unarchive',
  'star',
  'unstar',
] as const;

function bulkCommand(a: Args): ActCommand {
  const verb = ops.str(a.change) as ActCommand['verb'];
  if (!(VERBS as readonly string[]).includes(verb)) {
    throw new m.InputError(`change is one of ${VERBS.join(', ')}.`);
  }
  const w = (a.where && typeof a.where === 'object' ? a.where : {}) as Args;
  const target: ActTarget = {};
  for (const k of ['circle', 'company', 'city', 'tag'] as const) {
    if (ops.str(w[k])) target[k] = ops.str(w[k]);
  }
  if (w.due === true) target.due = true;
  if (w.starred === true) target.starred = true;
  if (w.never_in_touch === true) target.neverTouched = true;
  const cmd: ActCommand = { verb, target };
  const value = ops.str(a.value);
  if (verb === 'snooze') cmd.until = futureDay(value, 'value');
  if (verb === 'tag' || verb === 'untag') {
    if (!value || value.length > 60) throw new m.InputError('value is the tag’s name.');
    cmd.tag = value;
  }
  if (verb === 'circle') {
    if (!value) throw new m.InputError('value is the circle’s name, or "none".');
    cmd.circle = value.toLowerCase() === 'none' ? 'none' : value;
  }
  if (verb === 'cadence') {
    const days = Number(value);
    if (!value || !Number.isInteger(days) || days < 0 || days > 3650) {
      throw new m.InputError('value is a number of days (0 for never).');
    }
    cmd.cadenceDays = days;
  }
  return cmd;
}

const BULK_TOOLS: Tool[] = [
  {
    name: 'change_many',
    title: 'Change many people',
    description:
      'One change to a group of people: snooze until a day, tag, move to a circle, set a cadence, archive or star. First call it without apply to see who it would change, tell the user, then call it again with apply true. Can be undone for ten minutes.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        change: { type: 'string', enum: [...VERBS] },
        value: s(
          'snooze: YYYY-MM-DD. tag/untag: the tag. circle: its name or "none". cadence: days.',
        ),
        people: words('Exactly these people (names or ids).'),
        where: {
          type: 'object',
          description: 'Or: everyone matching all of these.',
          properties: {
            circle: s(''),
            company: s(''),
            city: s(''),
            tag: s(''),
            due: { type: 'boolean', description: 'Due for a check-in now.' },
            starred: { type: 'boolean' },
            never_in_touch: { type: 'boolean' },
          },
        },
        apply: { type: 'boolean', description: 'True makes the change. Default false: preview.' },
      },
      required: ['change'],
    },
    run: (db, a) => {
      const cmd = bulkCommand(a);
      const picked = list(a.people);
      if (!picked.length && !Object.keys(cmd.target).length) {
        throw new m.InputError('Say who: people, or at least one thing in where.');
      }
      const ids = (
        picked.length
          ? [...new Set(picked.map((p) => ops.whoIs(db, p)))]
          : resolveTarget(db, cmd.target, new Date(), { archived: cmd.verb === 'unarchive' })
      ).filter((id) => canShow(db, id));
      const names = peopleJson(db, ids.slice(0, 50)).map((p) => ({ id: p.id, name: p.name }));
      if (a.apply !== true) {
        return {
          applied: false,
          wouldDo: picked.length ? undefined : describeAct(cmd, ids.length),
          count: ids.length,
          people: names,
        };
      }
      const res = runAct(db, cmd, ids);
      return {
        applied: true,
        count: res.count,
        people: names,
        undo: rememberUndo(res.undo, ['/', '/people']),
      };
    },
  },
  {
    name: 'undo',
    title: 'Undo',
    description:
      'Put back a change, with the undo token another tool returned. Works for ten minutes, once.',
    write: true,
    inputSchema: { type: 'object', properties: { token: s('') }, required: ['token'] },
    run: (_db, a) => {
      const token = ops.str(a.token);
      if (!canUndo(token)) throw new ops.NotFound('That undo has expired or was already used.');
      void runUndo(token).catch((err) => console.error('[mcp] undo failed:', err));
      return { undone: true };
    },
  },
];

// ─── Small everyday changes ──────────────────────────────────────────────────

const EVERYDAY_TOOLS: Tool[] = [
  {
    name: 'snooze_person',
    title: 'Snooze a person',
    description: 'Hide someone’s check-in nudge until a day.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        person: who,
        until: s('YYYY-MM-DD. Or give days.'),
        days: n('Snooze for this many days.'),
      },
      required: ['person'],
    },
    run: (db, a) => {
      const id = ops.whoIs(db, ops.str(a.person));
      const day =
        Number(a.days) > 0
          ? addDays(todayIn(), Math.round(Number(a.days)))
          : futureDay(a.until, 'until');
      m.snoozePerson(db, id, day);
      return { snoozedUntil: day };
    },
  },
  {
    name: 'snooze_reminder',
    title: 'Snooze a reminder',
    description: 'Hide a reminder until a later day.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: { id: s('Reminder id (rem_…).'), until: s('YYYY-MM-DD.') },
      required: ['id', 'until'],
    },
    run: (db, a) => {
      const id = ops.str(a.id);
      if (!remindersJson(db, { ids: [id] })[0]) throw new ops.NotFound('No reminder with that id.');
      const day = futureDay(a.until, 'until');
      m.snoozeReminder(db, id, day);
      return { snoozedUntil: day };
    },
  },
  {
    name: 'add_date',
    title: 'Add a birthday or date',
    description: 'Save a birthday, anniversary or other yearly date for someone.',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        person: who,
        kind: { type: 'string', enum: ['birthday', 'anniversary', 'other'] },
        month: n('1–12.'),
        day: n('1–31.'),
        year: n('If known.'),
        label: s('What it is, for "other".'),
      },
      required: ['person', 'kind', 'month', 'day'],
    },
    run: (db, a) => {
      const kind = ops.str(a.kind);
      if (kind !== 'birthday' && kind !== 'anniversary' && kind !== 'other') {
        throw new m.InputError('kind is birthday, anniversary or other.');
      }
      return {
        id: m.addImportantDate(db, ops.whoIs(db, ops.str(a.person)), {
          kind,
          month: Number(a.month),
          day: Number(a.day),
          year: Number(a.year) || null,
          label: ops.str(a.label) || null,
        }),
      };
    },
  },
];

export const WORK_TOOLS: Tool[] = [
  ...PLAN_TOOLS,
  ...TEXT_TOOLS,
  ...LOOP_TOOLS,
  ...ATTENTION_TOOLS,
  ...TIDY_TOOLS,
  ...BULK_TOOLS,
  ...EVERYDAY_TOOLS,
];
