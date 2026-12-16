import { expect, test } from '@playwright/test';

/**
 * Settings → iPhone: pairing makes a QR code and a working device token for
 * the iPhone app's API; Sign out stops that token working.
 */
test('pair an iPhone, use its API, then sign it out', async ({ page, request }) => {
  await page.goto('/settings/iphone');
  await page.getByRole('button', { name: 'Pair an iPhone' }).click();
  await expect(page.getByRole('img', { name: 'QR code that pairs the iPhone app' })).toBeVisible();

  const href = await page.getByRole('link', { name: 'Open in the app' }).getAttribute('href');
  expect(href).toMatch(/^personalcrm:\/\/pair\?/);
  const params = new URL(href!.replace('personalcrm://', 'https://x/')).searchParams;
  const token = params.get('token')!;
  expect(token).toMatch(/^crmd_/);
  const auth = { Authorization: `Bearer ${token}` };

  // The phone says hello and names itself, then downloads its offline copy.
  expect((await request.get('/api/mobile/hello', { headers: auth })).status()).toBe(200);
  const named = await request.post('/api/mobile/hello', {
    headers: auth,
    data: { name: 'Test iPhone' },
  });
  expect(named.status()).toBe(200);
  const snap = await request.get('/api/mobile/snapshot', { headers: auth });
  expect(snap.status()).toBe(200);
  const body = (await snap.json()) as { version: number; people: unknown[] };
  expect(body.version).toBe(1);
  expect(Array.isArray(body.people)).toBe(true);

  await page.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: 'Test iPhone' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Sign out Test iPhone' }).click();
  await expect(row).toHaveCount(0);
  expect((await request.get('/api/mobile/hello', { headers: auth })).status()).toBe(401);
});

test('the phone API refuses requests without a paired token', async ({ request }) => {
  const res = await request.get('/api/mobile/snapshot', {
    headers: { Authorization: 'Bearer crmd_nope' },
    // No session cookie either: a signed-in browser doesn't get in this way.
  });
  expect(res.status()).toBe(401);
});
