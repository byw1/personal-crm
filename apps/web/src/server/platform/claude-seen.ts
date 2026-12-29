import { getSetting, setSetting, type Database } from '@crm/db';

/** Set when Claude says hello over MCP, so pages know to offer "Ask Claude". */
export const CLAUDE_SEEN_KEY = 'claude.seen';

/** Remember that Claude connected. At most one write a day. */
export function noteClaude(db: Database, client: unknown, now = Date.now()): void {
  const name = (client as { name?: unknown } | undefined)?.name;
  if (typeof name !== 'string' || !/claude|anthropic/i.test(name)) return;
  const last = getSetting<{ at: number }>(db, CLAUDE_SEEN_KEY)?.at ?? 0;
  if (now - last > 864e5) setSetting(db, CLAUDE_SEEN_KEY, { at: now });
}
