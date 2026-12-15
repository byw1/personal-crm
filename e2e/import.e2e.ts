import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const VCF = fileURLToPath(new URL('./fixtures/contacts.vcf', import.meta.url));

test('import a vCard into a circle, then importing again fills in instead of copying', async ({
  page,
}) => {
  await page.goto('/import');
  await page.locator('input[type=file]').setInputFiles(VCF);
  await expect(page.getByText('3 contacts')).toBeVisible();
  await expect(page.getByLabel('What to do with Ada')).toHaveValue('new');

  await page.getByLabel('Tag everyone in this import').fill('E2E import');
  await page.getByLabel('Put new people in a circle').selectOption({ label: 'Close' });
  await page.getByRole('button', { name: 'Import 3 people' }).click();
  await expect(page.getByText('Added 3 people.')).toBeVisible();

  await page.getByRole('link', { name: 'See them' }).click();
  for (const name of ['Ada Lovelace', 'Grace Hopper', 'Alan Turing']) {
    await expect(page.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
  }

  // The person page has what the card had.
  await page.getByRole('link', { name: /^Ada Lovelace/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ada@example.com' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Analytical Engines' }).first()).toBeVisible();
  await expect(page.getByLabel('Circle')).toHaveValue(/.+/);
  await expect(page.getByText(/Birthday/)).toBeVisible();

  // Same file again: everyone is matched to who's already there.
  await page.goto('/import');
  await page.locator('input[type=file]').setInputFiles(VCF);
  await expect(page.getByRole('button', { name: 'New 0' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fill in existing 3' })).toBeVisible();
});
