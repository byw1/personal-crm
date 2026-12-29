import { expect, test } from '@playwright/test';
import { addPerson, isoDay, uniqueName } from './helpers';

test('a reminder due today shows on Today and can be checked off', async ({ page }) => {
  const name = uniqueName('Radia');
  await addPerson(page, name);
  const title = `Send ${name.first} the paper`;

  const aside = page.getByRole('complementary');
  await aside.getByRole('button', { name: '+ Add a reminder' }).click();
  await aside.getByRole('textbox', { name: 'Reminder' }).fill(title);
  await aside.getByLabel('Day').fill(isoDay(0));
  await aside.getByRole('button', { name: 'Add reminder' }).click();
  await expect(page.getByText(title)).toBeVisible();

  await page.goto('/');
  await expect(page.getByText(title)).toBeVisible();
  // The row changes before the save comes back, and a reload would cut it off.
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.ok());
  await page
    .getByRole('checkbox', { name: `Done: ${title}` })
    .or(page.getByRole('button', { name: `Done: ${title}` }))
    .click();
  // It stays a moment, ticked, with Undo; gone on the next visit.
  await expect(
    page.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: 'Undo' }),
  ).toBeVisible();
  await saved;
  await page.reload();
  await expect(page.getByText(title)).toHaveCount(0);
});

test('a reminder for later does not show on Today yet', async ({ page }) => {
  const name = uniqueName('Annie');
  await addPerson(page, name);
  const title = `Ask ${name.first} about the trip`;
  const aside = page.getByRole('complementary');
  await aside.getByRole('button', { name: '+ Add a reminder' }).click();
  await aside.getByRole('textbox', { name: 'Reminder' }).fill(title);
  await aside.getByRole('button', { name: 'In a week' }).click();
  await expect(aside.getByLabel('Day')).toHaveValue(isoDay(7));
  await aside.getByRole('button', { name: 'Add reminder' }).click();
  await expect(page.getByText(title)).toBeVisible();

  await page.goto('/');
  await expect(page.getByText(title)).toHaveCount(0);
});
