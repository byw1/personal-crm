import { expect, test } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

test('a half-written note survives a closed tab', async ({ page, context }) => {
  const name = uniqueName('Maren');
  const url = await addPerson(page, name);
  await page.getByRole('textbox', { name: 'Add a note…' }).fill('Thinking about moving to Lisbon');
  await page.close();

  // Back on Today, it's listed; the link goes to it.
  const again = await context.newPage();
  await again.goto('/');
  await again.getByRole('link', { name: `Unfinished: Note about ${name.full}` }).click();
  await expect(again).toHaveURL(url);
  const box = again.getByRole('textbox', { name: 'Add a note…' });
  await expect(box).toHaveValue('Thinking about moving to Lisbon');
  await expect(again.getByText('Picked up where you left off.')).toBeVisible();

  // Saving it clears the draft.
  await again.getByRole('button', { name: 'Save note' }).click();
  await expect(box).toHaveValue('');
  await expect(again.getByRole('article').getByText('moving to Lisbon')).toBeVisible();
  await again.reload();
  await expect(box).toHaveValue('');
  await expect(again.getByText('Picked up where you left off.')).toHaveCount(0);
});

test('edits to a person are kept, and Discard, Cancel and Save clear them', async ({ page }) => {
  const name = uniqueName('Ivo');
  const url = await addPerson(page, name);
  const city = page.getByLabel('City', { exact: true });
  const picked = page.getByText('Picked up where you left off.');

  await page.goto(`${url}/edit`);
  await city.fill('Porto');
  await page.reload();
  await expect(city).toHaveValue('Porto');
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await expect(city).toHaveValue('');

  await city.fill('Braga');
  await page.getByRole('main').getByRole('link', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(url);
  await page.goto(`${url}/edit`);
  await expect(city).toHaveValue('');

  await city.fill('Faro');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByText('Faro').first()).toBeVisible();
  await page.waitForTimeout(700);
  await page.goto(`${url}/edit`);
  await expect(city).toHaveValue('Faro');
  await expect(picked).toHaveCount(0);
});

test('signing out clears drafts', async ({ page }) => {
  // The sign-in page after Sign out; the session itself stays for other specs.
  await page.goto('/people/new');
  await page.getByLabel('First name').fill('Halfway');
  const drafts = () =>
    page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('crm.draft.')).length);
  expect(await drafts()).toBe(1);
  await page.context().clearCookies();
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await drafts()).toBe(1);
  await page.goto('/login?bye=1');
  await expect.poll(drafts).toBe(0);
});
