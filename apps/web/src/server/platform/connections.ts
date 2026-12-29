import { apiKeys, desc, eq, isNull, oauthGrants, type Database } from '@crm/db';
import type { KeyScope } from './keys';

export interface Connection {
  id: string;
  name: string;
  scope: KeyScope;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
}

/** Claude's own keys: apps connected with one click, Claude Desktop, and pasted keys named for it. */
export function listConnections(db: Database): Connection[] {
  return db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      scope: apiKeys.scope,
      lastUsedAt: apiKeys.lastUsedAt,
      expiresAt: apiKeys.expiresAt,
      grant: oauthGrants.id,
    })
    .from(apiKeys)
    .leftJoin(oauthGrants, eq(oauthGrants.keyId, apiKeys.id))
    .where(isNull(apiKeys.revokedAt))
    .orderBy(desc(apiKeys.createdAt))
    .all()
    .filter((k) => k.grant || /claude/i.test(k.name))
    .map(({ grant: _grant, ...k }) => k);
}
