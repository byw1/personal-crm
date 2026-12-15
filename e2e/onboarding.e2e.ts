import { expect, test } from '@playwright/test';

// The sample people are covered by apps/web/test/sample.test.ts; loading them
// here would put extra people in front of the specs that share this database.

test('the tour walks through Today and ends on Help', async ({ page }) => {
  await page.goto('/?tour=1');
  const card = page.getByRole('dialog');
  await expect(card.getByRole('heading', { name: 'This is Today' })).toBeVisible();
  for (const title of ['Log a touch', 'Quick capture', 'Search and jump anywhere', 'That’s it']) {
    await card.getByRole('button', { name: 'Next' }).click();
    await expect(card.getByRole('heading', { name: title })).toBeVisible();
  }
  await card.getByRole('link', { name: 'Open Help' }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.getByRole('heading', { name: 'Help', exact: true })).toBeVisible();
});

test('Esc ends the tour and leaves Today as it was', async ({ page }) => {
  await page.goto('/?tour=1');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).not.toHaveURL(/tour=/);
});

test('Help lists the shortcuts and how to set up the iPhone', async ({ page }) => {
  await page.goto('/help');
  await expect(page.getByText('Search and commands')).toBeVisible();
  await expect(page.getByText('Log a touch').first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Capture from anywhere/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Take the tour' })).toBeVisible();
});

test('Settings → Backups opens', async ({ page }) => {
  await page.goto('/settings/backups');
  await expect(page.getByRole('button', { name: 'Back up now' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Restore', exact: true })).toBeVisible();
});
