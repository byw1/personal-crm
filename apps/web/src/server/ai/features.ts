/**
 * The AI assist features. Each takes a `Complete` function (see client.ts),
 * builds the prompt, asks for a JSON answer where it can, and checks the
 * answer before anything is shown or saved. Nothing here saves on its own:
 * the person picks what to keep.
 */
import { z } from 'zod';
import { addDays, parseMentions, weekday, type ParsedCapture } from '@crm/core/shared';
import type { Database } from '@crm/db';
import { AiError, parseJson, type Complete } from './client';
import { personDossier, plainMentions } from './context';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

function todayLine(today: string): string {
  return `Today is ${WEEKDAYS[weekday(today)]}, ${today}.`;
}

// ─── Quick capture ────────────────────────────────────────────────────────────

const CAPTURE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'people', 'company', 'followUp'],
  properties: {
    kind: nullable({ type: 'string', enum: ['call', 'text', 'meet', 'video', 'email'] }),
    people: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['firstName', 'lastName'],
        properties: { firstName: { type: 'string' }, lastName: nullable({ type: 'string' }) },
      },
    },
    company: nullable({ type: 'string' }),
    followUp: nullable({
      type: 'object',
      additionalProperties: false,
      required: ['dueOn', 'title'],
      properties: {
        dueOn: { type: 'string', description: 'YYYY-MM-DD' },
        title: nullable({ type: 'string' }),
      },
    }),
  },
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const CaptureAnswer = z.object({
  kind: z.enum(['call', 'text', 'meet', 'video', 'email']).nullable(),
  people: z.array(z.object({ firstName: z.string(), lastName: z.string().nullable() })).max(12),
  company: z.string().nullable(),
  followUp: z.object({ dueOn: z.string(), title: z.string().nullable() }).nullable(),
});

const CAPTURE_SYSTEM = `You read one line someone typed into their personal CRM about a person they know, and pull out structured facts. Rules:
- kind: how they were in touch, if the line says so: "call" (phone), "text" (texts, iMessage, WhatsApp, DMs), "meet" (in person: coffee, lunch, drinks, met up, visited), "video" (Zoom, FaceTime, Meet), "email". Null when it's just a fact to remember ("Sarah is moving to Austin").
- people: the people the line is about or with, never the writer ("I", "me", "we"). Split full names into first and last name; lastName is null when only a first name is given. Leave out people listed as already linked.
- company: where those people work, if the line says ("Sarah from Stripe"). A restaurant or venue where they met is not a company.
- followUp: only if the line asks for a follow-up or reminder ("follow up in 2 weeks", "remind me to send the deck Friday", "ping her next month"). dueOn is the calendar day it falls on, after today. title is the task in a few words starting with a verb ("Send the deck"), or null for a plain follow-up.
Never invent anything the line doesn't say.`;

/**
 * Read a quick-capture line with Claude. The rule-based reading (`rules`)
 * supplies the @mentions, which are already exact, and is what callers fall
 * back to if this throws.
 */
export async function aiParseCapture(
  complete: Complete,
  input: string,
  today: string,
  rules: ParsedCapture,
): Promise<ParsedCapture> {
  const linked = parseMentions(rules.text)
    .filter((m) => m.kind === 'person')
    .map((m) => m.name);
  const prompt = [
    todayLine(today),
    linked.length ? `Already linked (leave out of people): ${linked.join(', ')}` : null,
    '',
    `The line: ${plainMentions(rules.text)}`,
  ]
    .filter((l) => l !== null)
    .join('\n');
  const raw = await complete({
    system: CAPTURE_SYSTEM,
    prompt,
    schema: CAPTURE_SCHEMA,
    maxTokens: 2000,
    effort: 'low',
  });
  const parsed = CaptureAnswer.safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude’s reading of that line didn’t make sense.');
  const a = parsed.data;
  const linkedLower = new Set(linked.map((l) => l.toLowerCase()));
  const seen = new Set<string>();
  const names = a.people
    .map((p) => ({
      firstName: p.firstName.trim(),
      lastName: p.lastName?.trim() || null,
    }))
    .filter((p) => p.firstName)
    .map((p) => ({ ...p, text: [p.firstName, p.lastName].filter(Boolean).join(' ') }))
    .filter((p) => {
      const k = p.text.toLowerCase();
      if (seen.has(k) || linkedLower.has(k) || linkedLower.has(p.firstName.toLowerCase())) {
        return false;
      }
      seen.add(k);
      return true;
    });
  let followUp: ParsedCapture['followUp'] = null;
  if (a.followUp && DAY.test(a.followUp.dueOn) && a.followUp.dueOn > today) {
    // Anything more than two years out is a misreading.
    if (a.followUp.dueOn <= addDays(today, 730)) {
      const title = a.followUp.title?.trim();
      followUp = { dueOn: a.followUp.dueOn, title: title ? title.slice(0, 200) : null };
    }
  }
  return {
    text: rules.text,
    kind: a.kind,
    names,
    mentionIds: rules.mentionIds,
    company: a.company?.trim() || null,
    followUp,
  };
}

// ─── Person: catch me up, talking points, check-in text ──────────────────────

const VOICE = `You help one person keep up with the people in their life, using only the notes in their own personal CRM. Write plainly and warmly, like a thoughtful friend with a good memory. Never invent facts, names, dates or events that aren't in the notes. Refer to the person by the name they go by.`;

function dossierOrThrow(db: Database, personId: string) {
  const d = personDossier(db, personId);
  if (!d) throw new AiError('That person isn’t here any more.');
  return d;
}

/** One paragraph to read before you see someone. */
export async function catchMeUp(
  db: Database,
  complete: Complete,
  personId: string,
  today: string,
): Promise<string> {
  const d = dossierOrThrow(db, personId);
  const text = await complete({
    system: `${VOICE}\n\nWrite a single short paragraph (3 to 5 sentences, no heading, no bullet points, no markdown) that catches the reader up on this person before they meet: who they are to the reader, what's been going on in their life lately, anything open (a promise, a follow-up, news to ask about) and when they last spoke. If the notes are thin, say so briefly instead of padding.`,
    prompt: `${todayLine(today)}\n\n${d.text}`,
    maxTokens: 3000,
    effort: 'medium',
  });
  return text.replace(/^#+\s.*\n+/, '').trim();
}

const POINTS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['points'],
  properties: { points: { type: 'array', items: { type: 'string' } } },
};

/** Up to five things to bring up next time, from the notes. */
export async function suggestTalkingPoints(
  db: Database,
  complete: Complete,
  personId: string,
  today: string,
): Promise<string[]> {
  const d = dossierOrThrow(db, personId);
  const raw = await complete({
    system: `${VOICE}\n\nSuggest up to 5 things to bring up the next time the reader talks to this person: follow-ups on news in the notes (a new job, a move, a trip, a health thing, a kid's milestone), questions about plans they mentioned, things the reader promised. Each one is a short line in the reader's voice, under 12 words, like "Ask how the Austin move went". Skip anything already planned. Return fewer, or none, rather than generic filler like "Ask how they're doing".`,
    prompt: `${todayLine(today)}\n\n${d.text}`,
    schema: POINTS_SCHEMA,
    maxTokens: 3000,
    effort: 'medium',
  });
  const parsed = z.object({ points: z.array(z.string()) }).safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude’s suggestions came back garbled. Try again.');
  const have = new Set(d.talkingPoints.map((t) => t.trim().toLowerCase()));
  return parsed.data.points
    .map((p) => p.trim().replace(/^[-•*]\s*/, ''))
    .filter((p) => p && !have.has(p.toLowerCase()))
    .slice(0, 5)
    .map((p) => p.slice(0, 200));
}

export type DraftTone = 'casual' | 'warm' | 'brief';

const TONES: Record<DraftTone, string> = {
  casual: 'casual and friendly, like a text between friends',
  warm: 'warm and personal',
  brief: 'very short, one sentence',
};

/** A check-in text to send them, in the reader's voice. */
export async function draftCheckIn(
  db: Database,
  complete: Complete,
  personId: string,
  today: string,
  opts: { tone?: DraftTone; about?: string } = {},
): Promise<string> {
  const d = dossierOrThrow(db, personId);
  const tone = TONES[opts.tone ?? 'casual'];
  const about = opts.about?.trim().slice(0, 300);
  const text = await complete({
    system: `${VOICE}\n\nDraft a text message the reader could send to this person to check in. Write in the first person as the reader, ${tone}. One to three sentences, no greeting line like "Dear", no sign-off, no hashtags, at most one emoji. Mention something specific from the notes when there is something good to mention, so it doesn't read like a mass message. Reply with the message text only, nothing before or after it.`,
    prompt: `${todayLine(today)}\n${about ? `The reader wants the text to be about: ${about}\n` : ''}\n${d.text}`,
    maxTokens: 2000,
    effort: 'medium',
  });
  return text.replace(/^["“]|["”]$/g, '').trim();
}

// ─── Ask: plain-words search ─────────────────────────────────────────────────

export interface AskFilter {
  /** A short restatement of what was asked, shown above the results. */
  explanation: string;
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

const strings = { type: 'array', items: { type: 'string' } };
const ASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'explanation',
    'keywords',
    'roles',
    'places',
    'companies',
    'tags',
    'circles',
    'starred',
    'notInTouchForDays',
    'inTouchWithinDays',
    'neverInTouch',
    'sort',
  ],
  properties: {
    explanation: { type: 'string' },
    keywords: strings,
    roles: strings,
    places: strings,
    companies: strings,
    tags: strings,
    circles: strings,
    starred: nullable({ type: 'boolean' }),
    notInTouchForDays: nullable({ type: 'integer' }),
    inTouchWithinDays: nullable({ type: 'integer' }),
    neverInTouch: nullable({ type: 'boolean' }),
    sort: { type: 'string', enum: ['name', 'recent', 'longest_ago'] },
  },
};

const AskAnswer = z.object({
  explanation: z.string(),
  keywords: z.array(z.string()),
  roles: z.array(z.string()),
  places: z.array(z.string()),
  companies: z.array(z.string()),
  tags: z.array(z.string()),
  circles: z.array(z.string()),
  starred: z.boolean().nullable(),
  notInTouchForDays: z.number().int().nullable(),
  inTouchWithinDays: z.number().int().nullable(),
  neverInTouch: z.boolean().nullable(),
  sort: z.enum(['name', 'recent', 'longest_ago']),
});

/** What the CRM has, so Claude can map "my close friends" to the right circle. */
export interface AskVocabulary {
  circles: string[];
  tags: string[];
  cities: string[];
  companies: string[];
  titles: string[];
}

export function askVocabulary(db: Database): AskVocabulary {
  const col = (sql: string) =>
    (db.$client.prepare(sql).all() as { v: string }[]).map((r) => r.v).filter(Boolean);
  return {
    circles: col(`select name as v from circles order by sort`),
    tags: col(`select name as v from tags order by name`),
    cities: col(
      `select min(city) as v from people where deleted_at is null and city is not null
        group by city collate nocase order by count(*) desc limit 60`,
    ),
    companies: col(
      `select co.name as v from positions p join companies co on co.id = p.company_id
        where p.ended_on is null group by co.id order by count(*) desc limit 80`,
    ),
    titles: col(
      `select min(title) as v from positions where title is not null and ended_on is null
        group by title collate nocase order by count(*) desc limit 80`,
    ),
  };
}

const ASK_SYSTEM = `You turn a question about someone's contacts into a filter for their personal CRM. Fill in only what the question asks for; leave every other list empty and every other field null. Lists match if ANY entry matches, and all filled-in fields must match together.
- roles: job words to look for in titles, summaries and tags. Add the obvious variants ("founder" → "founder", "co-founder", "cofounder", "CEO").
- places: cities, regions or countries. Add common variants ("NYC" → "New York", "NYC"; "Bay Area" → "San Francisco", "Oakland", "Berkeley", "Palo Alto").
- companies, tags, circles: prefer names from the lists given, spelled as given.
- keywords: other words to match in names or anything written about them ("people who like climbing" → "climbing", "climb", "bouldering"). Don't repeat words already used in another field.
- "haven't talked to in 3 months" → notInTouchForDays 90 (this includes people never in touch). "talked to this week" → inTouchWithinDays 7. "never talked to" → neverInTouch true.
- sort: "longest_ago" for questions about who's been neglected, "recent" for recent contact, else "name".
- explanation: restate the question as a short filter description, under 12 words, like "Founders in Austin, not in touch for 3+ months".`;

export async function askToFilter(
  db: Database,
  complete: Complete,
  question: string,
  today: string,
): Promise<AskFilter> {
  const q = question.trim().slice(0, 500);
  if (!q) throw new AiError('Ask something first.');
  const v = askVocabulary(db);
  const list = (label: string, xs: string[]) => (xs.length ? `${label}: ${xs.join('; ')}` : null);
  const prompt = [
    todayLine(today),
    list('Circles', v.circles),
    list('Tags', v.tags),
    list('Cities in use', v.cities),
    list('Companies in use', v.companies),
    list('Job titles in use', v.titles),
    '',
    `The question: ${q}`,
  ]
    .filter((l) => l !== null)
    .join('\n');
  const raw = await complete({
    system: ASK_SYSTEM,
    prompt,
    schema: ASK_SCHEMA,
    maxTokens: 3000,
    effort: 'low',
  });
  const parsed = AskAnswer.safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude couldn’t turn that into a search. Try rewording.');
  const clean = (xs: string[]) =>
    [...new Set(xs.map((x) => x.trim()).filter(Boolean))].slice(0, 12);
  const days = (n: number | null) => (n && n > 0 ? Math.min(n, 3650) : null);
  const a = parsed.data;
  return {
    explanation: a.explanation.trim().slice(0, 140) || q,
    keywords: clean(a.keywords),
    roles: clean(a.roles),
    places: clean(a.places),
    companies: clean(a.companies),
    tags: clean(a.tags),
    circles: clean(a.circles),
    starred: a.starred,
    notInTouchForDays: days(a.notInTouchForDays),
    inTouchWithinDays: days(a.inTouchWithinDays),
    neverInTouch: a.neverInTouch,
    sort: a.sort,
  };
}

/** True when the filter would match everyone (Claude found nothing to filter on). */
export function isEmptyFilter(f: AskFilter): boolean {
  return (
    !f.keywords.length &&
    !f.roles.length &&
    !f.places.length &&
    !f.companies.length &&
    !f.tags.length &&
    !f.circles.length &&
    f.starred === null &&
    !f.notInTouchForDays &&
    !f.inTouchWithinDays &&
    !f.neverInTouch
  );
}
