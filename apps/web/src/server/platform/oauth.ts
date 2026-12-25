import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { apiKeys, and, eq, gt, isNull, lt, oauthGrants, type Database } from '@crm/db';
import { appSecret } from '../secret-box';
import { createApiKey, hashKey, type KeyScope } from './keys';
import { webAccessOn } from './web-access';

/**
 * One-click connect for Claude (docs/claude.md): the OAuth sign-in that MCP
 * apps use. The app sends you to `/connect/authorize`, you choose what it may
 * do, and it gets a code to swap for tokens.
 *
 * Each connection is an ordinary `api_keys` row, so it is listed, limited and
 * revoked in Settings like any key. Its tokens only work for `/api/mcp`.
 *
 * Which apps may ask: Claude on the web (only while web access is on) and
 * apps on your own computer (a loopback address). Anything else is refused,
 * so a stranger's site can't even show you the question.
 */

export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 90 * 864e5;
/** A client may lose the answer to a refresh; the old token works again for this long. */
export const REFRESH_GRACE_MS = 60_000;
const CODE_TTL_MS = 5 * 60_000;

const WEB_REDIRECTS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
];

export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const hmac = (label: string, value: string) =>
  createHmac('sha256', appSecret()).update(`${label}:${value}`).digest('base64url');

// ─── Where an app may send you back to ───────────────────────────────────────

export type RedirectKind = 'web' | 'computer';

export function redirectKind(uri: string): RedirectKind | null {
  if (WEB_REDIRECTS.includes(uri)) return 'web';
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return null;
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  return u.protocol === 'http:' && loopback && !u.username && !u.password && !u.hash
    ? 'computer'
    : null;
}

/** Same address, ignoring the port for loopback ones (apps pick a free port each time). */
function sameRedirect(a: string, b: string): boolean {
  if (a === b) return true;
  if (redirectKind(a) !== 'computer' || redirectKind(b) !== 'computer') return false;
  const x = new URL(a);
  const y = new URL(b);
  return x.hostname === y.hostname && x.pathname === y.pathname && x.search === y.search;
}

// ─── Registering an app ──────────────────────────────────────────────────────

interface Client {
  name: string;
  redirects: string[];
}

/** No terminal codes or look-alike tricks in a name shown on the approval screen. */
const cleanName = (v: unknown) =>
  (typeof v === 'string' ? v : '')
    .replace(/[^\p{L}\p{N} ._()'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40) || 'An app';

/**
 * Dynamic client registration. Nothing is stored: the client id is the
 * registration itself, signed, so strangers can't fill the database.
 */
export function registerClient(body: Record<string, unknown>) {
  const redirects = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (!redirects.length || redirects.length > 5) {
    throw new OAuthError('invalid_redirect_uri', 'Send one to five redirect_uris.');
  }
  for (const r of redirects) {
    if (typeof r !== 'string' || r.length > 300 || !redirectKind(r)) {
      throw new OAuthError(
        'invalid_redirect_uri',
        'Only Claude, or an app on this computer (http://localhost), can connect.',
      );
    }
  }
  const client: Client = { name: cleanName(body.client_name), redirects: redirects as string[] };
  const data = Buffer.from(JSON.stringify(client)).toString('base64url');
  return {
    client_id: `crmc_${data}.${hmac('client', data)}`,
    client_name: client.name,
    redirect_uris: client.redirects,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}

export function readClient(clientId: string): Client | null {
  const m = /^crmc_([A-Za-z0-9_-]{1,3000})\.([A-Za-z0-9_-]{43})$/.exec(clientId);
  if (!m) return null;
  const want = Buffer.from(hmac('client', m[1]!));
  if (!timingSafeEqual(want, Buffer.from(m[2]!))) return null;
  try {
    return JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')) as Client;
  } catch {
    return null;
  }
}

// ─── Approving ───────────────────────────────────────────────────────────────

export type AuthorizeParams = Record<string, string | undefined>;

export interface ConnectRequest {
  clientName: string;
  redirectUri: string;
  /** Where the answer goes, for the approval screen. */
  goesTo: string;
  kind: RedirectKind;
  challenge: string;
  state: string | null;
}

/** Check what an app asked for. Throws an OAuthError with a sentence to show. */
export function readAuthorize(db: Database, p: AuthorizeParams): ConnectRequest {
  const bad = (msg: string) => new OAuthError('invalid_request', msg);
  const client = readClient(p.client_id ?? '');
  if (!client) {
    throw bad(
      'This CRM doesn’t know that app any more. Remove the connection in Claude and add it again.',
    );
  }
  const redirectUri = p.redirect_uri ?? '';
  const kind = redirectKind(redirectUri);
  if (!kind || !client.redirects.some((r) => sameRedirect(r, redirectUri))) {
    throw bad('That app asked to send you somewhere it didn’t register. Nothing was connected.');
  }
  if (p.response_type !== 'code') throw bad('That app asked in a way this CRM doesn’t support.');
  if (p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge ?? '')) {
    throw bad('That app didn’t send the security code this CRM needs (PKCE, S256).');
  }
  if (p.resource && !isOurResource(p.resource)) {
    throw bad('That app asked for something this CRM doesn’t have.');
  }
  if (kind === 'web' && !webAccessOn(db)) {
    throw bad('Claude on the web and phone is turned off. Turn it on in Settings → Claude first.');
  }
  return {
    clientName: client.name,
    redirectUri,
    goesTo: new URL(redirectUri).host,
    kind,
    challenge: p.code_challenge!,
    state: p.state?.slice(0, 2000) ?? null,
  };
}

const isOurResource = (resource: string) => {
  try {
    return new URL(resource).pathname.replace(/\/$/, '') === '/api/mcp';
  } catch {
    return false;
  }
};

interface PendingCode {
  clientId: string;
  redirectUri: string;
  challenge: string;
  scope: KeyScope;
  name: string;
  expires: number;
  /** Set once swapped, so a second try can close the connection. */
  keyId?: string;
}

// One process serves the app, and codes live five minutes, so memory is enough.
// On globalThis because Next.js loads routes and actions as separate copies.
const g = globalThis as typeof globalThis & { __crmOauthCodes?: Map<string, PendingCode> };
const codes = (g.__crmOauthCodes ??= new Map());

/** You said yes: make a code and the address to go back to. */
export function approve(
  db: Database,
  p: AuthorizeParams,
  scope: KeyScope,
  issuer: string,
  now = Date.now(),
): string {
  const req = readAuthorize(db, p);
  for (const [k, v] of codes) if (v.expires < now) codes.delete(k);
  const code = randomBytes(32).toString('base64url');
  codes.set(hashKey(code), {
    clientId: p.client_id!,
    redirectUri: req.redirectUri,
    challenge: req.challenge,
    scope: scope === 'read' ? 'read' : 'write',
    name: req.kind === 'web' ? 'Claude (web and phone)' : req.clientName,
    expires: now + CODE_TTL_MS,
  });
  return back(req, { code, iss: issuer });
}

/** You said no: tell the app. */
export function deny(db: Database, p: AuthorizeParams): string {
  return back(readAuthorize(db, p), { error: 'access_denied' });
}

function back(req: ConnectRequest, params: Record<string, string>): string {
  const u = new URL(req.redirectUri);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (req.state !== null) u.searchParams.set('state', req.state);
  return u.toString();
}

// ─── Tokens ──────────────────────────────────────────────────────────────────

interface TokenAnswer {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
}

const answer = (access: string, refresh: string, expiresAt: number, now: number): TokenAnswer => ({
  access_token: access,
  token_type: 'Bearer',
  expires_in: Math.max(1, Math.floor((expiresAt - now) / 1000)),
  refresh_token: refresh,
});

const invalid = (msg: string) => new OAuthError('invalid_grant', msg);

const revoke = (db: Database, keyId: string, now: number) =>
  void db
    .update(apiKeys)
    .set({ revokedAt: new Date(now) })
    .where(and(eq(apiKeys.id, keyId), isNull(apiKeys.revokedAt)))
    .run();

export function exchangeToken(
  db: Database,
  body: Record<string, unknown>,
  now = Date.now(),
): TokenAnswer {
  const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : '');
  if (str('resource') && !isOurResource(str('resource'))) {
    throw new OAuthError('invalid_target', 'Unknown resource.');
  }
  if (str('grant_type') === 'authorization_code') return swapCode(db, str, now);
  if (str('grant_type') === 'refresh_token') return refresh(db, str('refresh_token'), now);
  throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

function swapCode(db: Database, str: (k: string) => string, now: number): TokenAnswer {
  const pending = codes.get(hashKey(str('code')));
  if (!pending || pending.expires < now) throw invalid('That code expired. Connect again.');
  if (pending.keyId) {
    // The same code twice: someone else has it. Close what it opened.
    revoke(db, pending.keyId, now);
    throw invalid('That code was already used. Connect again.');
  }
  const proof = createHash('sha256').update(str('code_verifier')).digest('base64url');
  if (
    proof !== pending.challenge ||
    str('client_id') !== pending.clientId ||
    str('redirect_uri') !== pending.redirectUri
  ) {
    throw invalid('That code belongs to another request.');
  }
  prune(db, now);
  const refreshToken = `crmrt_${randomBytes(32).toString('base64url')}`;
  const access = `crmat_${randomBytes(32).toString('base64url')}`;
  const expires = now + ACCESS_TTL_MS;
  pending.keyId = db.transaction((tx) => {
    // The row's own key is thrown away: only the tokens below can use it.
    const { id } = createApiKey(tx as unknown as Database, {
      name: pending.name,
      scope: pending.scope,
    });
    tx.insert(oauthGrants)
      .values({
        keyId: id,
        redirectUri: pending.redirectUri,
        accessHash: hashKey(access),
        accessExpiresAt: new Date(expires),
        refreshHash: hashKey(refreshToken),
        refreshExpiresAt: new Date(now + REFRESH_TTL_MS),
        rotatedAt: new Date(now),
      })
      .run();
    return id;
  });
  return answer(access, refreshToken, expires, now);
}

/** The tokens that follow this refresh token. Always the same ones, so a retry is harmless. */
const next = (token: string) => ({
  access: `crmat_${hmac('access', token)}`,
  refresh: `crmrt_${hmac('refresh', token)}`,
});

function refresh(db: Database, token: string, now: number): TokenAnswer {
  const hash = hashKey(token);
  const gone = () => invalid('This connection ended. Connect again.');
  const live = (row: { keyId: string }) =>
    db
      .select({ id: apiKeys.id })
      .from(apiKeys)
      .where(and(eq(apiKeys.id, row.keyId), isNull(apiKeys.revokedAt)))
      .get();
  const row = db.select().from(oauthGrants).where(eq(oauthGrants.refreshHash, hash)).get();
  const after = next(token);
  if (row) {
    if (!live(row) || row.refreshExpiresAt.getTime() < now) throw gone();
    const expires = now + ACCESS_TTL_MS;
    db.update(oauthGrants)
      .set({
        accessHash: hashKey(after.access),
        accessExpiresAt: new Date(expires),
        refreshHash: hashKey(after.refresh),
        prevRefreshHash: hash,
        refreshExpiresAt: new Date(now + REFRESH_TTL_MS),
        rotatedAt: new Date(now),
      })
      .where(eq(oauthGrants.id, row.id))
      .run();
    return answer(after.access, after.refresh, expires, now);
  }
  const old = db.select().from(oauthGrants).where(eq(oauthGrants.prevRefreshHash, hash)).get();
  if (!old || !live(old)) throw gone();
  if (now - old.rotatedAt.getTime() <= REFRESH_GRACE_MS) {
    return answer(after.access, after.refresh, old.accessExpiresAt.getTime(), now);
  }
  // An old token long after it was replaced was copied from somewhere.
  revoke(db, old.keyId, now);
  throw gone();
}

/** Connections nobody has used for 90 days can't come back, so take them off the list. */
function prune(db: Database, now: number) {
  for (const r of db
    .select({ keyId: oauthGrants.keyId })
    .from(oauthGrants)
    .where(lt(oauthGrants.refreshExpiresAt, new Date(now)))
    .all()) {
    revoke(db, r.keyId, now);
  }
}

/** The key row behind an access token, if the token is still good. */
export function keyIdForAccessToken(db: Database, token: string, now = Date.now()): string | null {
  return (
    db
      .select({ keyId: oauthGrants.keyId })
      .from(oauthGrants)
      .where(
        and(
          eq(oauthGrants.accessHash, hashKey(token)),
          gt(oauthGrants.accessExpiresAt, new Date(now)),
        ),
      )
      .get()?.keyId ?? null
  );
}

// ─── Discovery ───────────────────────────────────────────────────────────────

export const resourceMetadata = (origin: string) => ({
  resource: `${origin}/api/mcp`,
  authorization_servers: [origin],
  bearer_methods_supported: ['header'],
});

export const serverMetadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/connect/authorize`,
  token_endpoint: `${origin}/api/oauth/token`,
  registration_endpoint: `${origin}/api/oauth/register`,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  authorization_response_iss_parameter_supported: true,
});
