/**
 * Claude as chief of staff for the Sunday plan: one call that writes each
 * text from that person's notes, the dinner invite and a short line on the
 * week. Who's in the plan and on which day stays as the rules decided; only
 * the words change, and only when the answer checks out.
 */
import { z } from 'zod';
import type { Database } from '@crm/db';
import { AiError, parseJson, type Complete } from './client';
import { personDossier } from './context';
import { dayName, type WeekPlan } from '../model/plan';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['focus', 'texts', 'invite'],
  properties: {
    focus: { type: 'string' },
    texts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['personId', 'body'],
        properties: { personId: { type: 'string' }, body: { type: 'string' } },
      },
    },
    invite: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
};

const Answer = z.object({
  focus: z.string(),
  texts: z.array(z.object({ personId: z.string(), body: z.string() })),
  invite: z.string().nullable(),
});

const SYSTEM = `You are a thoughtful chief of staff helping one person keep up with the people in their life, using only the notes in their own personal CRM. For each person listed, write the text message the reader could send them on the planned day: first person, casual and warm, one to three sentences, at most one emoji, no sign-off. Mention something specific from that person's notes when there is something good to mention, so it doesn't read like a mass message; never invent facts. A birthday gets a birthday message. If a dinner is planned, write one short group invite for it. Finally write "focus": one or two plain sentences on what matters most in the reader's week (who is most overdue, any birthday, the dinner). Use each person's id exactly as given.`;

/** Rewrite the plan's texts, invite and focus line with Claude. Returns a new plan. */
export async function aiWritePlan(
  db: Database,
  complete: Complete,
  plan: WeekPlan,
  today: string,
): Promise<WeekPlan> {
  if (!plan.items.length) return plan;
  const items = plan.items.slice(0, 30);
  const blocks = items.map((it) => {
    const d = personDossier(db, it.personId, { maxItems: 6 });
    return `### id: ${it.personId}\nPlanned for ${dayName(it.day)} (${it.day}). Why: ${it.reason}.\n${(d?.text ?? `Name: ${it.name}`).slice(0, 2500)}`;
  });
  const dinner = plan.dinner
    ? `\n\nDinner planned for ${dayName(plan.dinner.day)} with ${plan.dinner.people.map((p) => p.name).join(', ')} (${plan.dinner.label}).`
    : '';
  const raw = await complete({
    system: SYSTEM,
    prompt: `Today is ${today}.${dinner}\n\nPeople this week:\n\n${blocks.join('\n\n')}`,
    schema: SCHEMA,
    maxTokens: 8000,
    effort: 'medium',
  });
  const parsed = Answer.safeParse(parseJson(raw));
  if (!parsed.success)
    throw new AiError('Claude’s plan came back garbled. The plain plan is still here.');
  const texts = new Map(
    parsed.data.texts.map((t) => [
      t.personId,
      t.body
        .trim()
        .replace(/^["“]|["”]$/g, '')
        .slice(0, 1000),
    ]),
  );
  return {
    ...plan,
    focus: parsed.data.focus.trim().slice(0, 600) || plan.focus,
    items: plan.items.map((it) => ({ ...it, body: texts.get(it.personId) || it.body })),
    dinner:
      plan.dinner && parsed.data.invite?.trim()
        ? { ...plan.dinner, invite: parsed.data.invite.trim().slice(0, 1000) }
        : plan.dinner,
    ai: true,
  };
}
