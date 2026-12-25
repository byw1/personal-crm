import type { Database } from '@crm/db';
import { PROMPTS } from '@/lib/claude-prompts';
import { listPeopleJson } from './data';
import type { KeyScope } from './keys';

/** The MCP side of the ready-made prompts (the words are in lib/claude-prompts.ts). */

export const PROMPT_NAMES = PROMPTS.map((p) => p.name);

export function listPrompts(scope: KeyScope) {
  return PROMPTS.filter((p) => scope === 'write' || !p.write).map((p) => ({
    name: p.name,
    title: p.title,
    description: p.description,
    arguments: p.args.map((a) => ({
      name: a.name,
      description: a.description,
      required: !!a.required,
    })),
  }));
}

export function getPrompt(scope: KeyScope, params: Record<string, unknown>) {
  const p = PROMPTS.find((x) => x.name === params.name && (scope === 'write' || !x.write));
  if (!p) return { error: `Unknown prompt: ${String(params.name)}` };
  const given = (params.arguments ?? {}) as Record<string, unknown>;
  const args: Record<string, string> = {};
  for (const a of p.args) {
    const v = typeof given[a.name] === 'string' ? (given[a.name] as string).trim() : '';
    if (!v && a.required) return { error: `${p.title} needs “${a.name}”.` };
    if (v) args[a.name] = v.slice(0, 20_000);
  }
  return {
    description: p.description,
    messages: [{ role: 'user', content: { type: 'text', text: p.text(args) } }],
  };
}

/** Names to pick from while filling in a prompt's `person`. */
export function completeArgument(db: Database, params: Record<string, unknown>) {
  const arg = (params.argument ?? {}) as { name?: unknown; value?: unknown };
  const value = typeof arg.value === 'string' ? arg.value.trim() : '';
  if (arg.name !== 'person' || !value) return { values: [], hasMore: false };
  const { people, total } = listPeopleJson(db, { q: value, limit: 20 });
  return { values: people.map((p) => p.name), total, hasMore: total > people.length };
}
