import { expect, test } from '@playwright/test';
import { addPerson, isoDay, uniqueName } from './helpers';

test('weekly review walks through who is due', async ({ page }) => {
  const name = uniqueName('Jean');
  const url = await addPerson(page, name, { circle: 'Inner circle' });
  await page.getByLabel('On', { exact: true }).fill(isoDay(-45));
  await page.getByRole('button', { name: 'Log touch' }).click();
  await expect(page.getByText(/ago/).first()).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('link', { name: /Start weekly review/ })).toBeVisible();
  await page.getByRole('link', { name: /Start weekly review/ }).click();
  await expect(page).toHaveURL(/\/review/);
  // The URL changes while the loading skeleton shows: wait for the first card.
  await expect(page.getByRole('article')).toBeVisible();

  // Other specs may have made people due too: skip them, log ours.
  let logged = false;
  for (let i = 0; i < 30; i++) {
    const card = page.getByRole('article');
    if (!(await card.isVisible())) break;
    if (await card.getByRole('link', { name: name.full }).isVisible()) {
      await card.getByRole('button', { name: 'Texted' }).click();
      logged = true;
    } else {
      await card.getByRole('button', { name: 'Skip' }).click();
    }
    await expect(card.or(page.getByRole('button', { name: 'Finish review' }))).toBeVisible();
    await page.waitForTimeout(100);
  }
  expect(logged).toBe(true);
  await page.getByRole('button', { name: 'Finish review' }).click();
  await page.getByRole('link', { name: 'Back to Today' }).last().click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto(url);
  await expect(page.getByText(/Texted/).first()).toBeVisible();
});
