import { expect, test } from '@playwright/test';
import { uniqueName } from './helpers';

/**
 * Settings → Integrations, the public API, the MCP server, webhooks and
 * rules, end to end. Everything this makes is removed at the end, since spec
 * files share one database (a leftover rule would change other tests).
 */
test('make a key, use the API and MCP, add a webhook and a rule', async ({ page, request }) => {
  test.setTimeout(90_000);
  await page.goto('/settings/integrations');
  await page.getByLabel('New key for').fill('e2e');
  await page.getByRole('button', { name: 'Make key' }).click();
  const key = (await page.getByTestId('new-api-key').textContent())!.trim();
  expect(key).toMatch(/^crm_/);
  // The setup snippets now carry the key.
  await expect(page.getByText(`claude mcp add --transport http crm`)).toContainText(key);
  const auth = { authorization: `Bearer ${key}` };

  // REST: wrong key, then add and find someone.
  expect(
    (await request.get('/api/v1/me', { headers: { authorization: 'Bearer nope' } })).status(),
  ).toBe(401);
  const name = uniqueName('Api');
  const created = await request.post('/api/v1/people', {
    headers: auth,
    data: { name: name.full, email: `${name.last}@example.com`, company: 'Acme' },
  });
  expect(created.status()).toBe(201);
  const person = await created.json();
  expect(person).toMatchObject({ name: name.full, company: 'Acme' });
  const touch = await request.post(`/api/v1/people/${person.id}/touches`, {
    headers: auth,
    data: { kind: 'call', note: 'From the API' },
  });
  expect(touch.status()).toBe(201);
  const spec = await request.get('/api/v1/openapi.json');
  expect((await spec.json()).openapi).toBe('3.1.0');

  // MCP
  const rpc = async (method: string, params: object = {}) =>
    (
      await request.post('/api/mcp', {
        headers: { ...auth, accept: 'application/json, text/event-stream' },
        data: { jsonrpc: '2.0', id: 1, method, params },
      })
    ).json();
  expect((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.serverInfo.name).toBe(
    'personal-crm',
  );
  const got = await rpc('tools/call', { name: 'get_person', arguments: { person: name.full } });
  expect(got.result.structuredContent.recentTouches[0].body).toBe('From the API');

  // The person shows in the app with the touch.
  await page.goto(`/people/${person.id}`);
  await expect(page.getByText('From the API')).toBeVisible();

  // A webhook: add, send a test, see the result, delete.
  await page.goto('/settings/integrations');
  await page.getByLabel('Send to').fill('http://127.0.0.1:9/nothing-listens-here');
  // One rare event: other specs run at the same time, and the page only shows
  // the last few sends, so theirs would push the test send off the list.
  await page.getByRole('button', { name: 'Someone is restored from the trash' }).click();
  await page.getByRole('button', { name: 'Add webhook' }).click();
  await expect(page.getByText('Added. Send a test to check it.')).toBeVisible();
  await page.getByRole('button', { name: 'Send test' }).click();
  await expect(page.getByRole('list', { name: 'Recent sends' })).toContainText('ping');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('nothing-listens-here')).toHaveCount(0);

  // A rule: when someone is tagged "e2e-rule", star them.
  await page.goto('/rules');
  await page.getByRole('button', { name: 'New rule' }).click();
  await page.getByLabel('When').selectOption('tag.added');
  await page.getByLabel('Add a condition').selectOption('tagIs');
  await page.getByLabel('Tag').fill('e2e-rule');
  await page.getByLabel('What to do').selectOption('star');
  await page.getByLabel('Name (optional)').fill('E2E star rule');
  await page.getByRole('button', { name: 'Save rule' }).click();
  await expect(page.getByRole('list', { name: 'Rules' })).toContainText('E2E star rule');

  await request.post(`/api/v1/people/${person.id}/tags`, {
    headers: auth,
    data: { tags: ['e2e-rule'] },
  });
  await expect(async () => {
    const p = await (await request.get(`/api/v1/people/${person.id}`, { headers: auth })).json();
    expect(p.starred).toBe(true);
  }).toPass({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByText('Ran 1 time')).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('E2E star rule')).toHaveCount(0);

  // Clean up: the person and the key.
  await request.delete(`/api/v1/people/${person.id}`, { headers: auth });
  await page.goto('/settings/integrations');
  await page.getByRole('button', { name: 'Revoke' }).first().click();
  await expect(page.getByText('No keys yet.')).toBeVisible();
  expect((await request.get('/api/v1/me', { headers: auth })).status()).toBe(401);
});

test('download the browser extension', async ({ page }) => {
  await page.goto('/settings/integrations');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download the extension (.zip)' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('personal-crm-extension.zip');
});
