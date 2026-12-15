import { expect, test } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

test('add a person, find them in the list, edit and star them', async ({ page }) => {
  const name = uniqueName('Margaret');
  const url = await addPerson(page, name, { company: 'Apollo Guidance', email: 'mh@example.com' });

  await expect(page.getByRole('link', { name: 'Apollo Guidance' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'mh@example.com' })).toBeVisible();

  // Search on the people list.
  await page.goto('/people');
  await page.getByRole('searchbox', { name: 'Search people' }).fill(name.last);
  await page.getByRole('searchbox', { name: 'Search people' }).press('Enter');
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByRole('link', { name: new RegExp(`^${name.full}`) })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Ada Lovelace/ })).toHaveCount(0);

  // Edit.
  await page.goto(`${url}/edit`);
  await page.getByLabel('Summary').fill('Wrote the flight software.');
  await page.getByLabel('City').fill('Boston');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByText('Wrote the flight software.')).toBeVisible();

  // Star, and they show on Starred.
  await page.getByRole('button', { name: 'Star' }).click();
  await expect(page.getByRole('button', { name: /Unstar|Starred/ })).toBeVisible();
  await page.goto('/people?starred=1');
  await expect(page.getByRole('link', { name: new RegExp(`^${name.full}`) })).toBeVisible();

  // The company page lists them.
  await page.goto(url);
  await page.getByRole('link', { name: 'Apollo Guidance' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Apollo Guidance' })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(name.full) }).first()).toBeVisible();
});

test('circle picked on the person page sticks', async ({ page }) => {
  const name = uniqueName('Katherine');
  const url = await addPerson(page, name);
  await page.getByRole('combobox', { name: /^Circle/ }).selectOption({ label: 'Network' });
  await expect(page.getByText(/next in|due/i).first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('combobox', { name: /^Circle/ }).locator('option:checked'),
  ).toHaveText('Network');
  await page.goto(`${url}/edit`);
  await expect(
    page.getByRole('combobox', { name: /^Circle/ }).locator('option:checked'),
  ).toHaveText(/Network/);
});
