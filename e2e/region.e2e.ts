import { expect, test } from '@playwright/test';
import { expectNoSideScroll } from './helpers';

// The region is shared by every test on this server, so this only saves the
// country it already has. Other countries are covered by unit tests.
test('the region form fills in what a country usually does, and saves', async ({ page }) => {
  await page.goto('/settings/region');
  const country = page.getByLabel('Country');
  await expect(country).toHaveValue('US'); // from the browser, at first run
  await country.selectOption('GB');
  await expect(page.getByLabel('Dates')).toHaveValue('dmy');
  await expect(page.getByLabel('Times')).toHaveValue('24');
  await expect(page.getByLabel('Weeks start on')).toHaveValue('1');
  await page.getByRole('button', { name: 'Use United States' }).click();
  await expect(page.getByLabel('Dates')).toHaveValue('mdy');
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: 'Save' }).click(),
  ]);
  await expect(country).toHaveValue('US');
});

test('text size and spacing apply at once and stay after a reload', async ({ page }) => {
  await page.goto('/settings/region');
  const h1 = page.getByRole('heading', { level: 1 });
  const size = () => h1.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.getByLabel('Text size').selectOption('larger');
  await page.getByLabel('Spacing').selectOption('roomy');
  expect(await size()).toBeCloseTo(before * 1.25, 1);
  for (const path of ['/settings/region', '/', '/people', '/people/new', '/insights']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-text', 'larger');
    await expect(page.locator('html')).toHaveAttribute('data-spacing', 'roomy');
    await expectNoSideScroll(page);
  }
});
