/**
 * Debriefs with Claude: a rambling voice note after a dinner, or a meeting
 * transcript, sorted into a note, talking points and reminders for each
 * person in it. Claude only gets the text, today's date, the meeting's title
 * and the names of the people already known to be there. Phone numbers,
 * emails and addresses are never sent. Nothing here saves: the answer is a
 * draft the person reviews (server/model/debrief.ts).
 */
import { z } from 'zod';
import { addDays, MAX_TRANSCRIPT_CHARS, weekday } from '@crm/core/shared';
import { AiError, parseJson, type Complete } from './client';
import { plainMentions } from './context';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ['call', 'text', 'meet', 'video', 'email'] as const;

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'summary', 'people'],
  properties: {
    kind: nullable({ type: 'string', enum: [...KINDS] }),
    summary: nullable({ type: 'string' }),
    people: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'wasThere', 'note', 'talkingPoints', 'reminders'],
        properties: {
          name: { type: 'string' },
          wasThere: { type: 'boolean' },
          note: nullable({ type: 'string' }),
          talkingPoints: { type: 'array', items: { type: 'string' } },
          reminders: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['title', 'dueOn'],
              properties: {
                title: { type: 'string' },
                dueOn: { type: 'string', description: 'YYYY-MM-DD' },
              },
            },
          },
        },
      },
    },
  },
};

const Answer = z.object({
  kind: z.enum(KINDS).nullable(),
  summary: z.string().nullable(),
  people: z
    .array(
      z.object({
        name: z.string(),
        wasThere: z.boolean(),
        note: z.string().nullable(),
        talkingPoints: z.array(z.string()),
        reminders: z.array(z.object({ title: z.string(), dueOn: z.string() })),
      }),
    )
    .max(40),
});

export interface AiDebriefPerson {
  name: string;
  wasThere: boolean;
  note: string | null;
  talkingPoints: string[];
  reminders: { title: string; dueOn: string }[];
}

export interface AiDebrief {
  kind: (typeof KINDS)[number] | null;
  summary: string | null;
  people: AiDebriefPerson[];
}

const SYSTEM_VOICE = `You help someone keep their personal CRM up to date. They just spoke a quick debrief out loud (dictated, so expect run-on sentences and transcription slips) after seeing or talking to people. Sort it into facts for each person they mention. Rules:
- people: everyone the debrief says something about, except the speaker ("I", "me", "we"). Use the name as said ("Sarah", "Tom Lee"); when someone matches a name on the "Known to be there" list, use that exact name. Include everyone on that list, even if the debrief says nothing about them.
- wasThere: true if the speaker was with them or in touch with them in what's described (dinner, call, texts); false for people only talked about ("Sarah's brother is moving to Denver").
- note: what's worth remembering about that person, in the speaker's voice, as short plain sentences: news, plans, family, work, preferences, how they seemed. Only what the debrief says about that person. Null if nothing beyond being there.
- talkingPoints: things to bring up next time with that person, each under 12 words, starting with a verb ("Ask how the Austin move went"). Only when the debrief gives a reason. Empty when none.
- reminders: things the speaker should do for that person by a day ("send her the deck Friday", "follow up in two weeks"), with dueOn the calendar day it falls on, after today. A title of a few words starting with a verb. Empty when none.
- kind: how they were in touch: "meet" (in person), "call", "video", "text", "email". Null if unclear.
- summary: one short line for the log, like "Dinner at Nopa with Sarah and Tom". Null if nothing fits.
Never invent anything the debrief doesn't say. Leave out filler and small talk.`;

const SYSTEM_TRANSCRIPT = `You help someone keep their personal CRM up to date from a meeting transcript or meeting notes. The reader was in the meeting. Sort it into what they should remember about each other person in it. Rules:
- people: the other people in the meeting, plus anyone discussed in a way worth remembering. Use names as written; when someone matches a name on the "Known to be there" list, use that exact name. Include everyone on that list. Never include the reader themselves (if the reader's name is unknown, leave out whoever seems to be them only if obvious; otherwise include all speakers). Leave out generic labels like "Speaker 1".
- wasThere: true for people in the meeting.
- note: a short summary for that person's timeline, 2 to 5 plain sentences: what they said, wanted, decided or shared about their life and work. Only what the transcript says. Null if they said nothing worth noting.
- talkingPoints: things to bring up next time with that person, under 12 words each, starting with a verb. Empty when none.
- reminders: action items the reader owes that person, with dueOn the calendar day (after today; if no day is given, pick a sensible one within two weeks). Title starts with a verb. Empty when none. Don't make reminders for things other people owe.
- kind: "video" for a video call, "call" for a phone call, "meet" in person. Null if unclear.
- summary: one line naming what the meeting was, like "Intro call with Stripe about payments". Null if unclear.
Never invent anything the transcript doesn't say.`;

/**
 * Ask Claude to sort a debrief or transcript. Throws an AiError the page can
 * show; callers fall back to the rule-based reading.
 */
export async function aiDebrief(
  complete: Complete,
  input: {
    mode: 'voice' | 'transcript';
    text: string;
    today: string;
    title?: string | null;
    knownNames?: string[];
  },
): Promise<AiDebrief> {
  const text = plainMentions(input.text).trim().slice(0, MAX_TRANSCRIPT_CHARS);
  if (!text) throw new AiError('Say or paste something first.');
  const known = (input.knownNames ?? []).filter(Boolean);
  const prompt = [
    `Today is ${WEEKDAYS[weekday(input.today)]}, ${input.today}.`,
    input.title ? `Meeting: ${input.title}` : null,
    known.length ? `Known to be there: ${known.join(', ')}` : null,
    '',
    input.mode === 'voice' ? 'The debrief:' : 'The transcript:',
    text,
  ]
    .filter((l) => l !== null)
    .join('\n');
  const raw = await complete({
    system: input.mode === 'voice' ? SYSTEM_VOICE : SYSTEM_TRANSCRIPT,
    prompt,
    schema: SCHEMA,
    maxTokens: 8000,
    effort: input.mode === 'voice' ? 'low' : 'medium',
  });
  const parsed = Answer.safeParse(parseJson(raw));
  if (!parsed.success) throw new AiError('Claude’s answer didn’t make sense. Try again.');
  const a = parsed.data;
  const latest = addDays(input.today, 730);
  const seen = new Set<string>();
  const people: AiDebriefPerson[] = [];
  for (const p of a.people) {
    const name = p.name.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name || /^(i|me|we|us|myself|speaker\s*\d*)$/i.test(name)) continue;
    const k = name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const lines = (list: string[], max: number) =>
      [...new Set(list.map((t) => t.trim().replace(/^[-•*]\s*/, '')).filter(Boolean))]
        .slice(0, max)
        .map((t) => t.slice(0, 200));
    people.push({
      name,
      wasThere: p.wasThere,
      note: p.note?.trim() ? p.note.trim().slice(0, 4000) : null,
      talkingPoints: lines(p.talkingPoints, 6),
      reminders: p.reminders
        .map((r) => ({ title: r.title.trim().slice(0, 200), dueOn: r.dueOn.trim() }))
        .filter((r) => r.title && DAY.test(r.dueOn) && r.dueOn > input.today && r.dueOn <= latest)
        .slice(0, 6),
    });
  }
  return {
    kind: a.kind,
    summary: a.summary?.trim() ? a.summary.trim().slice(0, 200) : null,
    people,
  };
}
