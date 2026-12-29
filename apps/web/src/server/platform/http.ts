import { getDb } from '@crm/db';
import { logSecurity } from '../model/security-log';
import { apiKeyLimiter, clientKey } from '../rate-limit';
import { findApiKey, isOauthToken, keyState, verifyApiKey, type KeyScope } from './keys';
import { fromInternet, internetBlocked, notHere } from './web-access';

/** Shared by `/api/v1` and `/api/mcp`: who's calling, and from where. */

export type Caller = { id: string; name: string; scope: KeyScope };

/**
 * `mcp`: the MCP server, which also takes the tokens of apps connected with
 * one click. From the internet those are the only thing it takes, so a
 * guessed or leaked API key is no use there.
 */
export function authenticate(
  req: Request,
  opts: { mcp?: boolean } = {},
): { ok: true; key: Caller } | { ok: false; response: Response } {
  const db = getDb();
  if (internetBlocked(db, req.headers)) return { ok: false, response: notHere() };
  const challenge = opts.mcp
    ? `Bearer realm="crm", resource_metadata="${originOf(req)}/.well-known/oauth-protected-resource/api/mcp"`
    : 'Bearer realm="crm"';
  const client = clientKey(req.headers);
  const from = { address: client, userAgent: req.headers.get('user-agent') };
  // These expire every hour, so a stale one is normal and never counts as a wrong key.
  if (isOauthToken(req.headers) || fromInternet(req.headers)) {
    const key = opts.mcp && isOauthToken(req.headers) ? verifyApiKey(db, req.headers) : null;
    if (key) {
      logSecurity(db, { kind: 'key_used', detail: key.name, keyId: key.id, ...from });
      return { ok: true, key };
    }
    return {
      ok: false,
      response: Response.json(
        { error: 'Connect to this CRM first, or connect again.' },
        { status: 401, headers: { 'www-authenticate': challenge } },
      ),
    };
  }
  const wait = apiKeyLimiter.retryAfter(client);
  if (wait > 0) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Too many wrong keys. Try again later.' },
        { status: 429, headers: { 'retry-after': String(Math.ceil(wait / 1000)) } },
      ),
    };
  }
  const key = verifyApiKey(db, req.headers);
  if (key) {
    apiKeyLimiter.succeed(client);
    logSecurity(db, { kind: 'key_used', detail: key.name, keyId: key.id, ...from });
    return { ok: true, key };
  }
  // A key that ran out isn't a guess: say so, and don't count it as one, or an
  // app still using it would lock out the others.
  const old = findApiKey(db, req.headers);
  if (old && keyState(old) === 'expired') {
    logSecurity(db, {
      kind: 'key_refused',
      detail: `${old.name} (expired)`,
      keyId: old.id,
      ...from,
    });
    return {
      ok: false,
      response: Response.json(
        { error: 'That API key has expired. Renew it in Settings → Integrations.' },
        { status: 401, headers: { 'www-authenticate': challenge } },
      ),
    };
  }
  const sent = !!(req.headers.get('authorization') || req.headers.get('x-api-key'));
  if (sent) {
    apiKeyLimiter.fail(client);
    logSecurity(db, {
      kind: 'key_refused',
      detail: old ? `${old.name} (revoked)` : 'Unknown key',
      keyId: old?.id,
      ...from,
    });
  }
  return {
    ok: false,
    response: Response.json(
      {
        error: sent
          ? 'That API key is wrong or was revoked. Make a new one in Settings → Integrations.'
          : 'Send an API key as “Authorization: Bearer crm_…”. Make one in Settings → Integrations.',
      },
      { status: 401, headers: { 'www-authenticate': challenge } },
    ),
  };
}

/** The address people reach the app at, for links in answers. */
export function originOf(req: Request): string {
  const h = req.headers;
  const host = h.get('x-forwarded-host')?.split(',')[0]?.trim() || h.get('host');
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (host) return `${proto || new URL(req.url).protocol.replace(':', '')}://${host}`;
  return new URL(req.url).origin;
}

/** A JSON body (or a form), as an object. Empty for none. */
export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  const type = req.headers.get('content-type') ?? '';
  const text = await req.text();
  if (!text.trim()) return {};
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
