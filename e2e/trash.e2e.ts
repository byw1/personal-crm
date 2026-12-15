import { expect, test } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

test('move to trash, undo, then trash and restore from the Trash page', async ({ page }) => {
  const name = uniqueName('Mary');
  const url = await addPerson(page, name);

  await page.goto(`${url}/edit`);
  await page.getByRole('button', { name: 'Move to trash' }).click();
  await expect(page).not.toHaveURL(/\/edit$/);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();

  await page.goto(`${url}/edit`);
  await page.getByRole('button', { name: 'Move to trash' }).click();
  await expect(page).not.toHaveURL(/\/edit$/);
  await page.goto('/people');
  await expect(page.getByRole('link', { name: new RegExp(`^${name.full}`) })).toHaveCount(0);

  await page.goto('/trash');
  const row = page.getByRole('listitem').filter({ hasText: name.full });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /Restore/ }).click();
  await expect(page.getByRole('listitem').filter({ hasText: name.full })).toHaveCount(0);
  await page.goto('/people');
  await expect(page.getByRole('link', { name: new RegExp(`^${name.full}`) })).toBeVisible();
});

test('deleting a note can be undone', async ({ page }) => {
  const name = uniqueName('Joan');
  await addPerson(page, name);
  await page.getByRole('textbox', { name: 'Add a note…' }).fill('Note to delete');
  await page.getByRole('button', { name: 'Save note' }).click();
  const note = page.getByRole('article').filter({ hasText: 'Note to delete' });
  await expect(page.getByText('Note to delete')).toBeVisible();
  await note.getByRole('button', { name: /Delete|Move to trash/ }).click();
  await expect(page.getByText('Note to delete')).toHaveCount(0);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect(page.getByText('Note to delete')).toBeVisible();
});
