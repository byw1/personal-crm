import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as dbPackage from '@crm/db';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
process.env.APP_SECRET = 'test-secret-that-is-long-enough';

let db: dbPackage.Database;
vi.mock('../src/server/db', () => ({ db: () => db }));
vi.mock('@crm/db', async (original) => ({
  ...(await original<typeof dbPackage>()),
  getDb: () => db,
}));

const { apiKeys, createDb, eq, oauthGrants, openSqlite, setSetting, upgradeOpen } = dbPackage;
const oauth = await import('../src/server/platform/oauth');
const { setWebAccess, webAccessOn, FUNNEL_HEADER } =
  await import('../src/server/platform/web-access');
const { turnOnWebAccess } = await import('../src/server/ops/web-access');
const { marksInternetRequests } = await import('../src/server/ops/access');
const { createApiKey, revokeApiKey } = await import('../src/server/platform/keys');
const { authenticate } = await import('../src/server/platform/http');
const { apiKeyLimiter } = await import('../src/server/rate-limit');
const { claudeReach } = await import('../src/server/claude-reach');
const { listConnections } = await import('../src/server/platform/connections');
const desktop = await import('../src/server/platform/desktop');
const { middleware, config } = await import('../src/middleware');
const mcp = await import('../src/app/api/mcp/route');
const token = await import('../src/app/api/oauth/token/route');
const register = await import('../src/app/api/oauth/register/route');

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/db/migrations',
);

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const WEB = 'https://claude.ai/api/mcp/auth_callback';
const LOCAL = 'http://localhost:4567/callback';
const VERIFIER = 'v'.repeat(43);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const ISSUER = 'https://crm.test';

const ask = (redirect: string, over: Record<string, string | undefined> = {}) => ({
  response_type: 'code',
  client_id: oauth.registerClient({ client_name: 'Claude Code', redirect_uris: [redirect] })
    .client_id,
  redirect_uri: redirect,
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  state: 'abc',
  resource: `${ISSUER}/api/mcp`,
  ...over,
});

const codeFrom = (url: string) => new URL(url).searchParams.get('code')!;

function connect(redirect = LOCAL, scope: 'read' | 'write' = 'write', now = Date.now()) {
  const p = ask(redirect);
  const body = {
    grant_type: 'authorization_code',
    code: codeFrom(oauth.approve(db, p, scope, ISSUER, now)),
    code_verifier: VERIFIER,
    client_id: p.client_id,
    redirect_uri: redirect,
  };
  return { body, tokens: oauth.exchangeToken(db, body, now) };
}

const refresh = (t: string, now?: number) =>
  oauth.exchangeToken(db, { grant_type: 'refresh_token', refresh_token: t }, now);

const mcpRequest = (bearer: string | null, headers: Record<string, string> = {}) =>
  new Request('http://crm.test/api/mcp', {
    method: 'POST',
    headers: {
      host: 'crm.test',
      'content-type': 'application/json',
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });

describe('which apps may ask to connect', () => {
  it('takes Claude and this computer, and nobody else', () => {
    for (const ok of [WEB, LOCAL, 'http://127.0.0.1:9/cb', 'http://[::1]:9/cb']) {
      expect(() => oauth.registerClient({ redirect_uris: [ok] }), ok).not.toThrow();
    }
    for (const bad of [
      'https://evil.example/cb',
      'https://claude.ai.evil.example/api/mcp/auth_callback',
      'https://claude.ai/api/mcp/auth_callback?x=1',
      'http://localhost.evil.example/cb',
      'http://localhost@evil.example/cb',
      'https://localhost/cb',
      'http://192.168.1.4/cb',
      'javascript:alert(1)',
      'nonsense',
    ]) {
      expect(() => oauth.registerClient({ redirect_uris: [bad] }), bad).toThrow();
    }
    expect(() => oauth.registerClient({})).toThrow();
  });

  it('cleans the name an app gives itself', () => {
    const c = oauth.registerClient({
      client_name: '<b>Claude</b>\u202e\n ok',
      redirect_uris: [LOCAL],
    });
    expect(c.client_name).toBe('bClaudeb ok');
  });

  it('refuses a made-up or edited client id', () => {
    const id = ask(LOCAL).client_id!;
    expect(oauth.readClient(id)).toMatchObject({ name: 'Claude Code' });
    expect(oauth.readClient(id.slice(0, -2) + 'xx')).toBeNull();
    expect(oauth.readClient('crmc_e30.' + 'A'.repeat(43))).toBeNull();
  });
});

describe('the approval request', () => {
  it('must match what the app registered, and use PKCE', () => {
    expect(oauth.readAuthorize(db, ask(LOCAL))).toMatchObject({
      kind: 'computer',
      goesTo: 'localhost:4567',
    });
    // Apps on this computer use a new port each time; nothing else may differ.
    const p = ask(LOCAL);
    const go = (over: object) => () => oauth.readAuthorize(db, { ...p, ...over });
    expect(go({ redirect_uri: 'http://localhost:9999/callback' })).not.toThrow();
    expect(go({ redirect_uri: 'http://localhost:9999/other' })).toThrow();
    expect(go({ redirect_uri: WEB })).toThrow();
    expect(go({ code_challenge_method: 'plain' })).toThrow(/PKCE/);
    expect(go({ code_challenge: undefined })).toThrow(/PKCE/);
    expect(go({ response_type: 'token' })).toThrow();
    expect(go({ resource: 'https://other.example/mcp' })).toThrow();
    expect(go({ client_id: 'crmc_x.y' })).toThrow();
  });

  it('refuses Claude on the web until that is turned on', () => {
    expect(() => oauth.readAuthorize(db, ask(WEB))).toThrow(/turned off/);
    setWebAccess(db, true);
    expect(oauth.readAuthorize(db, ask(WEB)).kind).toBe('web');
  });

  it('sends a no back without a code', () => {
    const u = new URL(oauth.deny(db, ask(LOCAL)));
    expect(Object.fromEntries(u.searchParams)).toEqual({ error: 'access_denied', state: 'abc' });
  });
});

describe('tokens', () => {
  it('swaps an approved code once, for the right app only', () => {
    const { body, tokens } = connect();
    expect(tokens.access_token).toMatch(/^crmat_/);
    expect(tokens.expires_in).toBe(3600);
    expect(listConnections(db)).toMatchObject([{ name: 'Claude Code', scope: 'write' }]);
    // Nothing usable is stored.
    expect(JSON.stringify(db.select().from(oauthGrants).all())).not.toContain(tokens.refresh_token);
    // A second use means the code leaked, so the connection closes.
    expect(() => oauth.exchangeToken(db, body)).toThrow(/already used/);
    expect(oauth.keyIdForAccessToken(db, tokens.access_token)).not.toBeNull();
    expect(authenticate(mcpRequest(tokens.access_token), { mcp: true }).ok).toBe(false);
    expect(listConnections(db)).toEqual([]);
  });

  it('refuses the wrong proof, app, address or a late code', () => {
    const p = ask(LOCAL);
    const now = Date.now();
    const code = codeFrom(oauth.approve(db, p, 'write', ISSUER, now));
    const good = {
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      client_id: p.client_id,
      redirect_uri: LOCAL,
    };
    const go =
      (over: object, at = now) =>
      () =>
        oauth.exchangeToken(db, { ...good, ...over }, at);
    expect(go({ code_verifier: 'w'.repeat(43) })).toThrow();
    expect(go({ client_id: ask('http://localhost:1/x').client_id })).toThrow();
    expect(go({ redirect_uri: 'http://localhost:1/callback' })).toThrow();
    expect(go({ code: 'nope' })).toThrow();
    expect(go({}, now + 6 * 60_000)).toThrow(/expired/);
    expect(go({ grant_type: 'password' })).toThrow();
    expect(go({})).not.toThrow();
  });

  it('renews, forgives a quick retry, and closes on a late one', () => {
    const t0 = Date.now();
    const { tokens: first } = connect(LOCAL, 'write', t0);
    const t1 = t0 + 3_600_000;
    expect(oauth.keyIdForAccessToken(db, first.access_token, t1)).toBeNull();
    const second = refresh(first.refresh_token, t1);
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(oauth.keyIdForAccessToken(db, second.access_token, t1)).not.toBeNull();
    // The answer got lost on the way: the same question gets the same answer.
    expect(refresh(first.refresh_token, t1 + 30_000)).toMatchObject({
      access_token: second.access_token,
      refresh_token: second.refresh_token,
    });
    const third = refresh(second.refresh_token, t1 + 3_600_000);
    // An hour later, a replaced token is a stolen one.
    expect(() => refresh(second.refresh_token, t1 + 7_200_000)).toThrow();
    expect(() => refresh(third.refresh_token, t1 + 7_200_001)).toThrow(/ended/);
    expect(listConnections(db)).toEqual([]);
  });

  it('stops at once when disconnected, and after 90 quiet days', () => {
    const { tokens } = connect();
    revokeApiKey(db, listConnections(db)[0]!.id);
    expect(authenticate(mcpRequest(tokens.access_token), { mcp: true }).ok).toBe(false);
    expect(() => refresh(tokens.refresh_token)).toThrow(/ended/);

    const old = connect();
    expect(() => refresh(old.tokens.refresh_token, Date.now() + 91 * 864e5)).toThrow();
  });

  it('moves its end date each time it is used, and obeys it', () => {
    const { tokens } = connect();
    const day60 = Date.now() + 60 * 864e5;
    const next = refresh(tokens.refresh_token, day60);
    expect(+listConnections(db)[0]!.expiresAt!).toBeGreaterThan(day60 + 89 * 864e5);
    // Still good for the hour, but the connection itself has run out.
    db.update(apiKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .run();
    expect(authenticate(mcpRequest(next.access_token), { mcp: true }).ok).toBe(false);
    expect(() => refresh(next.refresh_token)).toThrow(/ended/);
  });
});

describe('the MCP address', () => {
  it('tells an app where to sign in, and answers it afterwards', async () => {
    const no = await mcp.POST(mcpRequest(null));
    expect(no.status).toBe(401);
    expect(no.headers.get('www-authenticate')).toContain(
      'resource_metadata="http://crm.test/.well-known/oauth-protected-resource/api/mcp"',
    );
    const { tokens } = connect(LOCAL, 'read');
    expect((await mcp.POST(mcpRequest(tokens.access_token))).status).toBe(200);
    const ok = authenticate(mcpRequest(tokens.access_token), { mcp: true });
    expect(ok.ok && ok.key.scope).toBe('read');
  });

  it('keeps those tokens out of the rest of the API', () => {
    const { tokens } = connect();
    expect(authenticate(mcpRequest(tokens.access_token)).ok).toBe(false);
  });

  it('never counts an out-of-date token as a wrong key', () => {
    for (let i = 0; i < 60; i++) authenticate(mcpRequest('crmat_old'), { mcp: true });
    expect(apiKeyLimiter.retryAfter('direct')).toBe(0);
  });
});

describe('turning on web access', () => {
  it('refuses a Tailscale that doesn’t mark internet requests', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'crm-ts-'));
    const bin = join(dir, 'tailscale');
    const log = join(dir, 'log');
    const install = (version: string) => {
      const status = {
        Version: version,
        BackendState: 'Running',
        Self: { DNSName: 'm.t.ts.net.' },
      };
      writeFileSync(
        bin,
        `#!/bin/sh\necho "$*" >> '${log}'\n[ "$1" = status ] && echo '${JSON.stringify(status)}'\nexit 0\n`,
        { mode: 0o755 },
      );
    };
    vi.stubEnv('CRM_TAILSCALE_BIN', bin);
    try {
      install('1.72.1-tabc');
      expect(await turnOnWebAccess()).toMatch(/Update Tailscale/);
      expect(readFileSync(log, 'utf8')).not.toContain('funnel');
      expect(webAccessOn(db)).toBe(false);
      install('1.74.0-tabc');
      expect(await turnOnWebAccess()).toBeNull();
      expect(readFileSync(log, 'utf8')).toContain('funnel --bg');
      expect(webAccessOn(db)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('counts a version it can’t read as too old', () => {
    expect(marksInternetRequests(undefined)).toBe(false);
    expect(marksInternetRequests('dev')).toBe(false);
    expect(marksInternetRequests('1.9.0')).toBe(false);
    expect(marksInternetRequests('1.100.2')).toBe(true);
    expect(marksInternetRequests('2.0.0')).toBe(true);
  });
});

describe('from the internet', () => {
  const NET = { [FUNNEL_HEADER]: '?1' };

  it('answers nothing while web access is off', async () => {
    const { tokens } = connect();
    expect((await mcp.POST(mcpRequest(tokens.access_token, NET))).status).toBe(404);
    const post = (url: string) =>
      new Request(url, { method: 'POST', headers: { ...NET, 'content-length': '2' }, body: '{}' });
    expect((await token.POST(post('http://crm.test/api/oauth/token'))).status).toBe(404);
    expect((await register.POST(post('http://crm.test/api/oauth/register'))).status).toBe(404);
  });

  it('takes only connected apps when on, never a pasted key', async () => {
    setWebAccess(db, true);
    const { key } = createApiKey(db, { name: 'Zapier' });
    expect((await mcp.POST(mcpRequest(key, NET))).status).toBe(401);
    expect((await mcp.POST(mcpRequest(key))).status).toBe(200);
    const { tokens } = connect(WEB);
    expect((await mcp.POST(mcpRequest(tokens.access_token, NET))).status).toBe(200);
    // Strangers guessing keys can't lock out your own apps.
    for (let i = 0; i < 60; i++) await mcp.POST(mcpRequest(`crm_aaaaaaaa_${'x'.repeat(24)}`, NET));
    expect((await mcp.POST(mcpRequest(key))).status).toBe(200);
  });

  it('reaches Claude’s addresses and no page, sign-in or other API', () => {
    expect(config.matcher).toEqual([
      { source: '/:path*', has: [{ type: 'header', key: FUNNEL_HEADER }] },
    ]);
    const status = (path: string) => middleware(new NextRequest(`http://crm.test${path}`)).status;
    for (const open of [
      '/api/mcp',
      '/api/oauth/token',
      '/api/oauth/register',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource/api/mcp',
    ]) {
      expect(status(open), open).toBe(200);
    }
    for (const shut of [
      '/',
      '/login',
      '/setup',
      '/people',
      '/settings/claude',
      '/api/v1/people',
      '/api/connect/claim',
      '/api/health',
      '/api/mcp/x',
      '/_next/static/x.js',
    ]) {
      expect(status(shut), shut).toBe(404);
    }
    expect(status('/connect/authorize')).toBe(403);
  });

  it('caps the size of what strangers can post', async () => {
    const res = await register.POST(
      new Request('http://crm.test/api/oauth/register', {
        method: 'POST',
        headers: { 'content-length': '30000' },
        body: 'x'.repeat(30000),
      }),
    );
    expect(res.status).toBe(413);
  });
});

describe('knowing where Claude is', () => {
  it('goes from nowhere, to this computer, to anywhere', () => {
    expect(claudeReach()).toBeNull();
    connect(LOCAL);
    expect(claudeReach()).toBe('computer');
    setWebAccess(db, true);
    connect(WEB);
    expect(claudeReach()).toBe('anywhere');
    setWebAccess(db, false);
    expect(claudeReach()).toBe('computer');
  });

  it('needs a key that still works', () => {
    const { id } = createApiKey(db, { name: 'Claude' });
    expect(claudeReach()).toBeNull();
    setSetting(db, 'claude.seen', { at: 1 });
    expect(claudeReach()).toBe('computer');
    revokeApiKey(db, id);
    expect(claudeReach()).toBeNull();
  });
});

describe('the Claude Desktop extension', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  it('gives a key for a setup code once, and not after it runs out', () => {
    const code = desktop.newSetupCode('read');
    expect(desktop.claimSetupCode(db, code)).toMatch(/^crm_/);
    expect(desktop.claimSetupCode(db, code)).toBeNull();
    expect(desktop.claimSetupCode(db, desktop.newSetupCode('read', 0))).toBeNull();
    expect(db.select().from(apiKeys).where(eq(apiKeys.name, 'Claude Desktop')).all()).toMatchObject(
      [{ scope: 'read' }],
    );
  });

  it('connects by itself the first time, keeps the key private, and says when it is turned off', async () => {
    const code = desktop.newSetupCode('write');
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const body = Buffer.concat(chunks).toString();
        if (req.url === '/api/connect/claim') {
          const key = desktop.claimSetupCode(db, JSON.parse(body).code);
          res.writeHead(key ? 200 : 401, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ key }));
        }
        const out = await mcp.POST(
          new Request('http://crm.test/api/mcp', {
            method: 'POST',
            headers: { authorization: req.headers.authorization ?? '' },
            body,
          }),
        );
        res.writeHead(out.status, { 'content-type': 'application/json' });
        res.end(await out.text());
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const dir = mkdtempSync(join(tmpdir(), 'crm-desktop-'));
    const script = join(dir, 'index.js');
    const bundle = desktop.desktopBundle(url, code).toString('latin1');
    expect(bundle).toContain('"manifest_version": "0.3"');
    expect(bundle).not.toMatch(/crm_[a-z0-9]{8}_/);
    writeFileSync(script, (await import('../src/server/platform/desktop-proxy')).DESKTOP_PROXY);
    const run = (messages: object[], env: Record<string, string> = {}) =>
      new Promise<any[]>((resolve) => {
        const child = spawn(process.execPath, [script], {
          env: { ...process.env, CRM_URL: url, CRM_SETUP_CODE: code, CRM_CONFIG_DIR: dir, ...env },
        });
        let out = '';
        child.stdout.on('data', (d) => (out += d));
        child.on('close', () =>
          resolve(
            out.trim()
              ? out
                  .trim()
                  .split('\n')
                  .map((l) => JSON.parse(l))
              : [],
          ),
        );
        child.stdin.end(messages.map((x) => JSON.stringify(x)).join('\n') + '\n');
      });

    const hello = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'claude-ai', version: '1' } },
    };
    const [init] = await run([hello, { jsonrpc: '2.0', method: 'notifications/initialized' }]);
    expect(init.result.serverInfo.name).toBe('personal-crm');
    expect(claudeReach()).toBe('computer');
    const file = join(dir, 'claude-desktop.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))[url].key).toMatch(/^crm_/);

    // Second start: the saved key, not the spent code.
    expect((await run([{ jsonrpc: '2.0', id: 2, method: 'ping' }]))[0].result).toEqual({});
    revokeApiKey(db, listConnections(db)[0]!.id);
    const [off] = await run([{ jsonrpc: '2.0', id: 3, method: 'ping' }]);
    expect(off.error.message).toMatch(/turned off/);
    const [gone] = await run([{ jsonrpc: '2.0', id: 4, method: 'ping' }], {
      CRM_CONFIG_DIR: join(dir, 'other'),
    });
    expect(gone.error.message).toMatch(/ran out/);
  }, 20_000);
});
