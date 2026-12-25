import 'server-only';
import {
  apiKeys,
  and,
  eq,
  getSetting,
  gt,
  isNull,
  oauthGrants,
  or,
  setSetting,
  type Database,
} from '@crm/db';
import type { ClaudeReach } from '@/lib/claude-reach';
import { db } from './db';
import { redirectKind } from './platform/oauth';
import { CLAUDE_SEEN_KEY } from './platform/claude-seen';
import { webAccessOn } from './platform/web-access';

/** Where the user's Claude can reach this CRM from, for pages deciding what to show. */
export function claudeReach(d: Database = db()): ClaudeReach {
  const grants = d
    .select({ redirectUri: oauthGrants.redirectUri })
    .from(oauthGrants)
    .innerJoin(apiKeys, eq(apiKeys.id, oauthGrants.keyId))
    .where(and(isNull(apiKeys.revokedAt), gt(apiKeys.expiresAt, new Date())))
    .all();
  if (webAccessOn(d) && grants.some((g) => redirectKind(g.redirectUri) === 'web'))
    return 'anywhere';
  if (grants.some((g) => redirectKind(g.redirectUri) === 'computer')) return 'computer';
  // Claude Desktop, or a pasted key: Claude has said hello and a key still works.
  if (!getSetting(d, CLAUDE_SEEN_KEY)) return null;
  const key = d
    .select({ id: apiKeys.id })
    .from(apiKeys)
    .where(
      and(
        isNull(apiKeys.revokedAt),
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
      ),
    )
    .limit(1)
    .get();
  return key ? 'computer' : null;
}

/** An API key saved by the old AI features, which no longer exist. */
export const hasOldAiKey = (d: Database = db()) => !!getSetting<{ key?: string }>(d, 'ai')?.key;
export const deleteOldAiKey = (d: Database = db()) => setSetting(d, 'ai', undefined);
