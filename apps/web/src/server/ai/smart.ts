/**
 * Claude's part in the smarter daily loop. Each takes a `Complete` (so tests
 * use a fake) and checks the answer before anything is shown or saved:
 *
 * - `findLoopsWithClaude`: promises in recent notes the text rules missed.
 *   Only loops whose source is one we sent are kept.
 * - `aiAct`: a ⌘K command in your own words, as a structured command whose
 *   circle, tag, company and city names must be ones the CRM has. Nothing
 *   runs until you press Enter on the preview.
 * - `widenQuestion` / `rerankMeaning`: search by meaning. Claude adds search
 *   words, then rereads the matching snippets and keeps the ones that answer
 *   the question. Results are always real notes.
 */
import { z } from 'zod';
import {
  addDays,
  parseCadenceWords,
  parseWhenWords,
  weekday,
  type ActCommand,
  type ActVocabulary,
} from '@crm/core/shared';
import { AiError, parseJson, type Complete } from './client';
import type { LoopCandidate } from '../model/loops';
import type { MeaningHit } from '../model/meaning';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const todayLine = (today: string) => `Today is ${WEEKDAYS[weekday(today)]}, ${today}.`;
const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ─── Open loops ───────────────────────────────────────────────────────────────

export interface LoopSource {
  kind: 'note' | 'touch';
  id: string;
  personId: string | null;
  /** First name of who it's about, if one person. */
  about: string | null;
  text: string;
  at: Date;
}

const LOOPS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['loops'],
  properties: {
    loops: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'title', 'quote', 'dueOn'],
        properties: {
          source: { type: 'integer', description: 'The number of the entry it came from' },
          title: { type: 'string' },
          quote: { type: 'string' },
          dueOn: nullable({ type: 'string', description: 'YYYY-MM-DD' }),
        },
      },
    },
  },
};

const LoopsAnswer = z.object({
  loops: z.array(
    z.object({
      source: z.number().int(),
      title: z.string(),
      quote: z.string(),
      dueOn: z.string().nullable(),
    }),
  ),
});

const LOOPS_SYSTEM = `You read entries from someone's personal CRM (notes about people they know, and logs of when they were in touch) and find open loops: things the writer promised or needs to do for or with that person and hasn't done yet. Examples: "said I'd send her the deck", "owe him an intro to Dana", "she asked for my recruiter's email", "we should get dinner when he's back from Tokyo" (only if the writer committed to it).
Rules:
- Only the writer's own to-dos, never what the other person will do.
- Skip anything the entry says is already done, and vague wishes ("should catch up sometime").
- title: the task in under 10 words, starting with a verb, naming the person ("Send Sarah the deck").
- quote: the exact words from the entry it came from.
- dueOn: the day it was promised for, if the entry says or clearly implies one (after today), else null.
- Return an empty list when there are none. Never invent.`;

export async function findLoopsWithClaude(
  complete: Complete,
  sources: LoopSource[],
  today: string,
): Promise<LoopCandidate[]> {
  if (!sources.length) return [];
  const list = sources.slice(0, 60);
  const prompt = [
    todayLine(today),
    '',
    ...list.map(
      (s, i) =>
        `[${i + 1}] ${s.kind === 'note' ? 'Note' : 'Touch log'}${s.about ? ` about ${s.about}` : ''}, ${s.at.toISOString().slice(0, 10)}:\n${s.text.slice(0, 1500)}`,
    ),
  ].join('\n');
  const raw = await complete({
    system: LOOPS_SYSTEM,
    prompt,
    schema: LOOPS_SCHEMA,
    maxTokens: 4000,
    effort: 'low',
  });
  const parsed = LoopsAnswer.safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude’s list of open loops came back garbled.');
  const out: LoopCandidate[] = [];
  for (const l of parsed.data.loops) {
    const src = list[l.source - 1];
    const title = l.title.trim().replace(/[.!]$/, '');
    if (!src || !title || title.length > 160) continue;
    const dueOn =
      l.dueOn && DAY.test(l.dueOn) && l.dueOn > today && l.dueOn <= addDays(today, 730)
        ? l.dueOn
        : null;
    out.push({
      sourceKind: src.kind,
      sourceId: src.id,
      personId: src.personId,
      title,
      quote: (l.quote.trim() || title).slice(0, 400),
      dueOn,
      foundBy: 'ai',
    });
  }
  return out;
}

// ─── ⌘K commands ──────────────────────────────────────────────────────────────

const strOrNull = nullable({ type: 'string' });
const ACT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['understood', 'verb', 'target', 'until', 'tag', 'circle', 'cadence'],
  properties: {
    understood: { type: 'boolean' },
    verb: {
      type: 'string',
      enum: [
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
      ],
    },
    target: {
      type: 'object',
      additionalProperties: false,
      required: ['circle', 'company', 'city', 'tag', 'list', 'due', 'starred', 'neverTouched'],
      properties: {
        circle: strOrNull,
        company: strOrNull,
        city: strOrNull,
        tag: strOrNull,
        list: strOrNull,
        due: { type: 'boolean' },
        starred: { type: 'boolean' },
        neverTouched: { type: 'boolean' },
      },
    },
    until: { ...strOrNull, description: 'snooze: YYYY-MM-DD' },
    tag: { ...strOrNull, description: 'tag/untag: the tag name' },
    circle: { ...strOrNull, description: 'circle: the circle to move them to, or "none"' },
    cadence: { ...strOrNull, description: 'cadence: like "2 weeks", "monthly", "never"' },
  },
};

const ActAnswer = z.object({
  understood: z.boolean(),
  verb: z.enum([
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
  ]),
  target: z.object({
    circle: z.string().nullable(),
    company: z.string().nullable(),
    city: z.string().nullable(),
    tag: z.string().nullable(),
    list: z.string().nullable(),
    due: z.boolean(),
    starred: z.boolean(),
    neverTouched: z.boolean(),
  }),
  until: z.string().nullable(),
  tag: z.string().nullable(),
  circle: z.string().nullable(),
  cadence: z.string().nullable(),
});

const ACT_SYSTEM = `You turn a command typed into a personal CRM's command bar into one structured bulk change. The change is one verb applied to a group of people:
- snooze (hide their check-in nudge until a day), unsnooze, tag, untag, circle (move to a circle), cadence (how often to check in), archive, unarchive, star, unstar.
The group: fill in only what the command says, using names exactly as given in the lists (circles, companies, cities, tags, smart lists). due: people due for a check-in now. starred. neverTouched: never been in touch.
Set understood to false if the command isn't one of these changes, names something not in the lists, or doesn't say who.`;

/** Claude's reading of a command, checked against what the CRM has. Null if it isn't one. */
export async function aiAct(
  complete: Complete,
  text: string,
  today: string,
  v: ActVocabulary,
): Promise<ActCommand | null> {
  const list = (label: string, xs: string[]) =>
    xs.length ? `${label}: ${xs.slice(0, 150).join('; ')}` : `${label}: (none)`;
  const raw = await complete({
    system: ACT_SYSTEM,
    prompt: [
      todayLine(today),
      list('Circles', v.circles),
      list('Companies', v.companies),
      list('Cities', v.cities),
      list('Tags', v.tags),
      list('Smart lists', v.lists),
      '',
      `The command: ${text.slice(0, 300)}`,
    ].join('\n'),
    schema: ACT_SCHEMA,
    maxTokens: 2000,
    effort: 'low',
  });
  const parsed = ActAnswer.safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude couldn’t read that as a command.');
  const a = parsed.data;
  if (!a.understood) return null;
  // Every name must be one the CRM really has (any case), spelled as stored.
  const pick = (name: string | null, from: string[]) =>
    name ? (from.find((x) => x.toLowerCase() === name.trim().toLowerCase()) ?? false) : null;
  const target: ActCommand['target'] = {};
  for (const [k, from] of [
    ['circle', v.circles],
    ['company', v.companies],
    ['city', v.cities],
    ['tag', v.tags],
    ['list', v.lists],
  ] as const) {
    const got = pick(a.target[k], from);
    if (got === false) return null;
    if (got) target[k] = got;
  }
  if (a.target.due) target.due = true;
  if (a.target.starred) target.starred = true;
  if (a.target.neverTouched) target.neverTouched = true;
  if (!Object.keys(target).length) return null;
  const cmd: ActCommand = { verb: a.verb, target };
  switch (a.verb) {
    case 'snooze': {
      const until =
        a.until && DAY.test(a.until) ? a.until : a.until ? parseWhenWords(a.until, today) : null;
      if (!until || until <= today || until > addDays(today, 730)) return null;
      cmd.until = until;
      break;
    }
    case 'tag':
    case 'untag': {
      const tag = a.tag?.trim();
      if (!tag || tag.length > 60) return null;
      if (a.verb === 'untag') {
        const known = pick(tag, v.tags);
        if (!known) return null;
        cmd.tag = known;
      } else cmd.tag = tag;
      break;
    }
    case 'circle': {
      if (a.circle?.toLowerCase() === 'none') cmd.circle = 'none';
      else {
        const c = pick(a.circle, v.circles);
        if (!c) return null;
        cmd.circle = c;
      }
      break;
    }
    case 'cadence': {
      const d = a.cadence ? parseCadenceWords(a.cadence) : null;
      if (d === null) return null;
      cmd.cadenceDays = d;
      break;
    }
  }
  return cmd;
}

// ─── Search by meaning ────────────────────────────────────────────────────────

const TERMS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['terms'],
  properties: { terms: { type: 'array', items: { type: 'string' } } },
};

/** Words and short phrases a note answering the question might use. Only the question is sent. */
export async function widenQuestion(complete: Complete, question: string): Promise<string[]> {
  const raw = await complete({
    system: `Someone is searching the notes in their personal CRM (short notes about friends and contacts). Give 10 to 25 words or two-word phrases that a note answering their question would likely contain, including synonyms, casual phrasings and related events. Lowercase. No names of people. Example: "who was thinking about leaving their job?" → quit, leaving, resign, new job, job hunt, interviewing, burned out, laid off, offer, career change, sabbatical, startup.`,
    prompt: question.slice(0, 500),
    schema: TERMS_SCHEMA,
    maxTokens: 1500,
    effort: 'low',
  });
  const parsed = z.object({ terms: z.array(z.string()) }).safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude’s search words came back garbled.');
  return [
    ...new Set(
      parsed.data.terms
        .map((t) => t.trim().toLowerCase().replace(/["*]/g, ''))
        .filter((t) => t.length >= 2 && t.length <= 40),
    ),
  ].slice(0, 30);
}

const RERANK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['matches'],
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['entry', 'why'],
        properties: { entry: { type: 'integer' }, why: { type: 'string' } },
      },
    },
  },
};

/** Keep the hits that answer the question, best first, each with a short reason. */
export async function rerankMeaning(
  complete: Complete,
  question: string,
  hits: MeaningHit[],
): Promise<MeaningHit[]> {
  if (!hits.length) return [];
  const list = hits.slice(0, 40);
  const raw = await complete({
    system: `You help someone search the notes in their personal CRM. Given their question and numbered entries (notes and logs about people), pick the entries that actually answer it, best first. Leave out entries that only share a word. For each, "why" is under 15 words, in plain language, about that person ("Said in March she's interviewing at Figma"). Return an empty list if none fit. Never invent.`,
    prompt: [
      `The question: ${question.slice(0, 500)}`,
      '',
      ...list.map(
        (h, i) =>
          `[${i + 1}] ${h.at.toISOString().slice(0, 10)}, about ${h.people.map((p) => p.name).join(', ') || 'someone'}:\n${h.text.slice(0, 600)}`,
      ),
    ].join('\n'),
    schema: RERANK_SCHEMA,
    maxTokens: 3000,
    effort: 'low',
  });
  const parsed = z
    .object({ matches: z.array(z.object({ entry: z.number().int(), why: z.string() })) })
    .safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude’s answer came back garbled.');
  const out: MeaningHit[] = [];
  const used = new Set<number>();
  for (const m of parsed.data.matches) {
    const h = list[m.entry - 1];
    if (!h || used.has(m.entry)) continue;
    used.add(m.entry);
    out.push({ ...h, why: m.why.trim().slice(0, 200) || null });
  }
  return out;
}
