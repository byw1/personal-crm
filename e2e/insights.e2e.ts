import { expect, test } from '@playwright/test';
import { addPerson, isoDay, uniqueName } from './helpers';

test('insights and the person card count logged touches', async ({ page }) => {
  const name = uniqueName('Ines');
  await addPerson(page, name, { circle: 'Inner circle' });
  for (const days of [-20, -6]) {
    await page.getByLabel('On', { exact: true }).fill(isoDay(days));
    await page.getByRole('button', { name: 'Log touch' }).click();
    await expect(page.getByText(/ago/).first()).toBeVisible();
  }

  await page.reload();
  const card = page.locator('section', { hasText: 'Keeping in touch' });
  await expect(card).toBeVisible();
  await expect(card.getByText(/2 in all/)).toBeVisible();
  await expect(card.getByRole('img', { name: /Touches with .* each week/ })).toBeVisible();

  await page.goto('/insights');
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Touches per week/ })).toBeVisible();
  await expect(page.getByText('Circle health')).toBeVisible();
  await expect(page.getByRole('heading', { name: /in people/ })).toBeVisible();
});
