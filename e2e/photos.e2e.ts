import { expect, test } from '@playwright/test';
import { addPerson, LOCAL_TOKEN, uniqueName } from './helpers';

/**
 * What the Mac app does, by its API: send named faces from Apple Photos and
 * a ⌥Space quick capture. Then the owner sees them in the CRM.
 */
const auth = { Authorization: `Bearer ${LOCAL_TOKEN}` };

test('faces from Apple Photos link to people and show on their page', async ({ page }) => {
  const name = uniqueName('Phoebe');
  const url = await addPerson(page, name);
  const stranger = uniqueName('Zed');
  const res = await page.request.post('/api/local/photos/sync', {
    headers: auth,
    data: {
      people: [
        {
          id: `P-${name.last}`,
          name: name.full,
          photos: 12,
          first: '2021-03-01T12:00:00Z',
          last: '2026-11-03T12:00:00Z',
          lastAsset: 'A1',
        },
        { id: `Z-${stranger.last}`, name: stranger.full, photos: 3, last: '2026-01-01T00:00:00Z' },
      ],
    },
  });
  expect(res.ok()).toBe(true);
  expect(await res.json()).toMatchObject({ seen: 2, linked: 1 });

  // Without the token the Mac app's API isn't there at all.
  expect((await page.request.get('/api/local/photos')).status()).toBe(404);

  await page.goto(url);
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Photos', exact: true }),
  });
  await expect(card).toContainText('12 photos since 2021');

  await page.goto('/settings/photos');
  await expect(page.getByRole('heading', { name: 'Linked (1)' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: stranger.full });
  await row.getByRole('button', { name: 'Add as a new person' }).click();
  await expect(page.getByRole('heading', { name: 'Linked (2)' })).toBeVisible();
  await page.getByRole('link', { name: stranger.full }).click();
  await expect(page.getByRole('heading', { level: 1, name: stranger.full })).toBeVisible();
  await expect(page.getByText('3 photos')).toBeVisible();
});

test('the Mac quick capture logs a touch', async ({ page }) => {
  const name = uniqueName('Quincy');
  const url = await addPerson(page, name);
  const preview = await page.request.post('/api/local/capture/preview', {
    headers: auth,
    data: { text: `Coffee with ${name.full}` },
  });
  expect(await preview.json()).toMatchObject({ label: 'Met', ready: true });
  const saved = await page.request.post('/api/local/capture/save', {
    headers: auth,
    data: { text: `Coffee with ${name.full}` },
  });
  expect(saved.ok()).toBe(true);
  expect((await saved.json()).summary).toBe(`Logged a meeting with ${name.full}.`);
  await page.goto(url);
  await expect(page.getByText(`Coffee with ${name.full}`).first()).toBeVisible();
});
