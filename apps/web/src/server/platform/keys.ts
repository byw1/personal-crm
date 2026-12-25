import { createHash, randomBytes } from 'node:crypto';
import { apiKeys, and, desc, eq, isNull, type Database } from '@crm/db';
import { InputError } from '../model/mutations';
import { keyIdForAccessToken } from './oauth';

/**
 * API keys for the public API, the MCP server and the browser extension.
 * A key looks like `crm_ab12cd34_<secret>`: the 8-character prefix is kept
 * to tell keys apart in Settings, and only the SHA-256 of the whole key is
 * stored, so the database never holds a usable key.
 */

export type KeyScope = 'read' | 'write';

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  scope: KeyScope;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

const PREFIX_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function newPrefix(): string {
  const bytes = randomBytes(8);
  return [...bytes].map((b) => PREFIX_ALPHABET[b % PREFIX_ALPHABET.length]).join('');
}

/** Make a key. The full key is returned once and never again. */
export function createApiKey(
  db: Database,
  input: { name: string; scope?: KeyScope },
): { id: string; key: string; prefix: string } {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new InputError('Give the key a name, like “Zapier” or “Claude”.');
  const scope: KeyScope = input.scope === 'read' ? 'read' : 'write';
  const prefix = newPrefix();
  const key = `crm_${prefix}_${randomBytes(24).toString('base64url')}`;
  const id = db
    .insert(apiKeys)
    .values({ name, prefix, scope, keyHash: hashKey(key) })
    .returning({ id: apiKeys.id })
    .get().id;
  return { id, key, prefix };
}

export function listApiKeys(db: Database): ApiKeyInfo[] {
  return db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      prefix: apiKeys.prefix,
      scope: apiKeys.scope,
      lastUsedAt: apiKeys.lastUsedAt,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(isNull(apiKeys.revokedAt))
    .orderBy(desc(apiKeys.createdAt))
    .all();
}

export function revokeApiKey(db: Database, id: string): void {
  db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, id)).run();
}

/** The key in `Authorization: Bearer …` (or `X-API-Key`), if it's live. */
export function verifyApiKey(
  db: Database,
  headers: Headers,
): { id: string; name: string; scope: KeyScope } | null {
  const raw =
    headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1] ??
    headers.get('x-api-key')?.trim() ??
    '';
  // An app connected with one click sends a short-lived token that stands for its key.
  const granted = raw.startsWith('crmat_') ? keyIdForAccessToken(db, raw) : null;
  if (!granted && !/^crm_[a-z0-9]{8}_[A-Za-z0-9_-]{20,}$/.test(raw)) return null;
  const match = granted ? eq(apiKeys.id, granted) : eq(apiKeys.keyHash, hashKey(raw));
  const row = db
    .select()
    .from(apiKeys)
    .where(and(match, isNull(apiKeys.revokedAt)))
    .get();
  if (!row) return null;
  // "Last used" to the minute is plenty; don't write on every call.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id)).run();
  }
  return { id: row.id, name: row.name, scope: row.scope };
}

/** Does this header look like an API key at all (vs. the capture key)? */
export const looksLikeApiKey = (headers: Headers) =>
  /^(Bearer\s+)?crm_[a-z0-9]{8}_/i.test(
    headers.get('authorization') ?? headers.get('x-api-key') ?? '',
  );

/** Is this the token of an app connected with one click (see oauth.ts)? */
export const isOauthToken = (headers: Headers) =>
  /^Bearer\s+crmat_/i.test(headers.get('authorization') ?? '');
