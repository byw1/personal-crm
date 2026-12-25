import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { OWNER, expectNoSideScroll } from './helpers';

/**
 * Settings → Claude and one-click connect, playing the part of Claude Code:
 * introduce yourself, send the person to approve, swap the code, use the
 * tools, and get disconnected.
 */
test('connect an app in one click, use it, and disconnect it', async ({
  page,
  browser,
  request,
  baseURL,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const says: string[] = [];
  const app = createServer((req, res) => {
    if (req.url?.startsWith('/callback')) says.push(req.url);
    res.end('Connected. You can close this.');
  });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  const redirect = `http://localhost:${(app.address() as AddressInfo).port}/callback`;

  // What a signed-out app is told.
  const first = await request.post('/api/mcp', {
    data: { jsonrpc: '2.0', id: 1, method: 'ping' },
  });
  expect(first.status()).toBe(401);
  const about = /resource_metadata="([^"]+)"/.exec(first.headers()['www-authenticate']!)![1]!;
  const resource = await (await request.get(about)).json();
  expect(resource.resource).toBe(`${baseURL}/api/mcp`);
  const server = await (
    await request.get(`${resource.authorization_servers[0]}/.well-known/oauth-authorization-server`)
  ).json();
  const reg = await request.post(server.registration_endpoint, {
    data: { client_name: 'E2E App', redirect_uris: [redirect] },
  });
  expect(reg.status()).toBe(201);
  const { client_id } = await reg.json();
  const verifier = 'e'.repeat(50);
  const ask = `${server.authorization_endpoint}?${new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'st',
    resource: resource.resource,
  })}`;

  // Signed out: sign in, and land back on the question.
  const fresh = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const signedOut = await fresh.newPage();
  await signedOut.goto(ask);
  await expect(signedOut).toHaveURL(/\/login\?next=/);
  await signedOut.getByLabel('Email').fill(OWNER.email);
  await signedOut.getByLabel('Password').fill(OWNER.password);
  await signedOut.getByRole('button', { name: 'Sign in', exact: true }).click();
  // The passkey offer comes in between only where this browser could use one.
  const question = signedOut.getByRole('heading', { name: 'Connect E2E App?' });
  const notNow = signedOut.getByRole('button', { name: 'Not now' });
  await expect(question.or(notNow)).toBeVisible();
  if (await notNow.isVisible()) await notNow.click();
  await expect(question).toBeVisible();
  await signedOut.getByRole('button', { name: 'Don’t allow' }).click();
  await expect.poll(() => says.length).toBe(1);
  expect(says[0]).toContain('error=access_denied');
  await fresh.close();

  await page.goto(ask);
  await expect(page.getByText(new URL(redirect).host)).toBeVisible();
  await expectNoSideScroll(page);
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect.poll(() => says.length).toBe(2);
  const back = new URL(says[1]!, redirect).searchParams;
  expect(back.get('state')).toBe('st');
  const swapped = await request.post(server.token_endpoint, {
    form: {
      grant_type: 'authorization_code',
      code: back.get('code')!,
      code_verifier: verifier,
      client_id,
      redirect_uri: redirect,
    },
  });
  expect(swapped.status()).toBe(200);
  const auth = { authorization: `Bearer ${(await swapped.json()).access_token}` };
  const rpc = (method: string, params = {}) =>
    request.post('/api/mcp', { headers: auth, data: { jsonrpc: '2.0', id: 1, method, params } });
  const due = await (await rpc('tools/call', { name: 'whats_due', arguments: {} })).json();
  expect(due.result.isError).toBeFalsy();

  // With an app on this computer connected, the "Ask Claude" buttons show there, not on a phone.
  await page.goto('/scan');
  const button = page.getByRole('button', { name: 'Read a printed card with Claude' });
  if (isMobile) await expect(button).toBeHidden();
  else await expect(button).toBeVisible();

  await page.goto('/settings/claude');
  await expectNoSideScroll(page);
  await page.getByRole('button', { name: 'Disconnect E2E App' }).click();
  await expect(page.getByText('Nothing yet. Pick one below.')).toBeVisible();
  expect((await rpc('ping')).status()).toBe(401);
  app.close();
});

test('the internet address opens nothing but Claude’s connection', async ({ request }) => {
  const headers = { 'tailscale-funnel-request': '?1' };
  for (const path of ['/', '/login', '/people', '/api/health', '/api/v1/me']) {
    expect((await request.get(path, { headers })).status(), path).toBe(404);
  }
  // Web access is off, so even that part is closed.
  const mcp = await request.post('/api/mcp', { headers, data: {} });
  expect(mcp.status()).toBe(404);
});

test('the Claude Desktop download is a file for signed-in people only', async ({
  page,
  playwright,
  baseURL,
}) => {
  await page.goto('/settings/claude');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download for Claude Desktop' }).click();
  expect((await download).suggestedFilename()).toBe('personal-crm.mcpb');
  const stranger = await playwright.request.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  expect((await stranger.post('/api/connect/desktop', { form: { scope: 'write' } })).status()).toBe(
    401,
  );
  await stranger.dispose();
});

test('old links to the AI pages still lead somewhere', async ({ page }) => {
  await page.goto('/settings/ai');
  await expect(page).toHaveURL(/\/settings\/claude$/);
  await page.goto('/people/ask?q=who%20moved%3F');
  await expect(page).toHaveURL(/\/people\/meaning\?q=who%20moved%3F$/);
});
