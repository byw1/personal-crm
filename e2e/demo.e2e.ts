import { expect, test, type Page } from '@playwright/test';

/** The public demo (docs/demo.md): private to each visitor, and closed off. */

async function openDemo(page: Page) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/demo$/);
  await page.getByRole('button', { name: 'Open the demo' }).click();
  await expect(page.getByText('This is Today')).toBeVisible();
  await page.keyboard.press('Escape');
}

test('two visitors never see each other’s changes', async ({ page, browser }) => {
  await openDemo(page);
  await page.goto('/people/new');
  await page.getByLabel('First name').fill('Zebulon');
  await page.getByRole('button', { name: 'Add person' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Zebulon' })).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await openDemo(other);
  await other.goto('/people');
  await expect(other.getByText('Maya Okafor')).toBeVisible();
  await expect(other.getByText('Zebulon')).toHaveCount(0);
  // Not even with the address.
  await other.goto(new URL(page.url()).pathname);
  await expect(other.getByText(/not found|could not be found/i).first()).toBeVisible();
  await expect(other.getByText('Zebulon')).toHaveCount(0);
  await other.context().close();

  await page.goto('/people');
  await expect(page.getByText('Zebulon')).toBeVisible();

  // Start over, then sign out.
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByText('This is Today')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/people');
  await expect(page.getByText('Zebulon')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Open the demo' })).toBeVisible();
});

test('what needs a real computer or account is off', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/loop$/);
  await page.getByRole('link', { name: 'Backups' }).click();
  await expect(page.getByText('This part isn’t in the demo')).toBeVisible();
  for (const path of ['/settings/email', '/settings/integrations', '/settings/backups']) {
    const res = await page.request.get(path, { maxRedirects: 0 });
    expect(res.headers().location, path).toBe('/not-in-demo');
  }
  for (const path of ['/api/v1/people', '/api/mcp', '/api/local/status', '/api/mobile/hello']) {
    expect((await page.request.get(path)).status(), path).toBe(404);
  }
});

test('without a demo of your own there is nothing to see', async ({ request }) => {
  const people = await request.get('/people', { maxRedirects: 0 });
  expect(people.headers().location).toBe('/demo?ended=1');
  expect((await request.get('/api/export?format=json')).status()).toBe(401);
  // The header that names a sandbox is the server's own.
  const forged = await request.get('/people', {
    maxRedirects: 0,
    headers: { 'x-crm-demo-sandbox': 'x', cookie: 'crm_demo=x' },
  });
  expect(forged.status()).toBe(303);
  const cross = await request.post('/demo/start', { headers: { 'sec-fetch-site': 'cross-site' } });
  expect(cross.status()).toBe(403);
});
