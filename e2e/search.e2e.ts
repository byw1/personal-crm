import { expect, test } from '@playwright/test';
import { addPerson, openPalette, uniqueName } from './helpers';

test('⌘K finds a person and a note, and opens them', async ({ page, isMobile }) => {
  const name = uniqueName('Evelyn');
  const url = await addPerson(page, name, { company: 'Census Bureau' });
  const path = new URL(url).pathname;
  const phrase = `zebra${Math.random().toString(36).slice(2, 6)}`;
  await page
    .getByRole('textbox', { name: 'Add a note…' })
    .fill(`Talked about the ${phrase} project`);
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText(phrase)).toBeVisible();

  // Type a name and press Enter straight away: it opens them, it doesn't add a new person.
  await page.goto('/');
  let dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(name.full);
  await dialog.getByRole('combobox').press('Enter');
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();

  // Notes show their text.
  await page.goto('/');
  dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(phrase);
  const hit = dialog.getByRole('option', { name: `Note: Talked about the ${phrase} project` });
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page).toHaveURL(new RegExp(path));

  // Still only one of them.
  await page.goto(`/people?q=${name.last}`);
  await expect(page.getByRole('link', { name: new RegExp(`^${name.full}`) })).toHaveCount(1);
});

test('⌘K runs commands', async ({ page, isMobile }) => {
  await page.goto('/people');
  const dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill('new person');
  await dialog.getByRole('combobox').press('Enter');
  await expect(page).toHaveURL(/\/people\/new/);
});
