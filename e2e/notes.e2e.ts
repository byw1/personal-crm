import { expect, test } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

test('notes: markdown, pinning and @mentions', async ({ page }) => {
  const friend = uniqueName('Dorothy');
  const friendUrl = await addPerson(page, friend);
  const name = uniqueName('Hedy');
  const url = await addPerson(page, name);

  const box = page.getByRole('textbox', { name: 'Add a note…' });
  await box.fill('Loves **frequency hopping** and old films');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.locator('strong', { hasText: 'frequency hopping' })).toBeVisible();
  await expect(box).toHaveValue('');

  // Pinned note.
  await box.fill('Pinned: allergic to peanuts');
  await page.getByLabel('Pin to the top').check();
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText('Pinned: allergic to peanuts')).toBeVisible();

  // Mention someone: pick from the suggestions.
  await box.fill(`Introduced me to @${friend.first}`);
  await page.getByRole('option', { name: new RegExp(friend.full) }).click();
  await page.getByRole('button', { name: 'Save note' }).click();
  const mention = page.getByRole('link', { name: new RegExp(friend.full) });
  await expect(mention.first()).toBeVisible();

  // The mentioned person sees it too.
  await page.goto(friendUrl);
  await expect(page.getByText(/Introduced me to/)).toBeVisible();

  await page.goto(url);
  await page.reload();
  await expect(page.getByText('Pinned: allergic to peanuts')).toBeVisible();
});
