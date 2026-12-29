import { expect, test } from '@playwright/test';
import { addPerson, expectNoSideScroll, uniqueName } from './helpers';

test('add a custom field from a person, edit it, and manage it in Settings', async ({ page }) => {
  const url = await addPerson(page, uniqueName('Fiona'));
  const field = `Shoe size ${uniqueName('x').last}`;
  const details = page.locator('#details');

  // A new number field: a wrong value is refused and nothing typed is lost.
  await details.getByRole('button', { name: '+ Add a detail' }).click();
  const which = details.getByLabel('Which detail');
  if (await which.count()) await which.selectOption({ label: 'New field…' });
  await details.getByLabel('Field name').fill(field);
  await details.getByLabel('Kind').selectOption({ label: 'Number' });
  await details.getByLabel('Value').fill('big');
  await details.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(details.getByRole('alert')).toContainText('isn’t a number');
  await expect(details.getByLabel('Field name')).toHaveValue(field);
  await expect(details.getByLabel('Kind').locator('option:checked')).toHaveText('Number');
  await expect(details.getByLabel('Value')).toHaveValue('big');
  await details.getByLabel('Value').fill('1200');
  await details.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(details.getByText('1,200')).toBeVisible();

  // Edit in place, remove, undo.
  await details.getByRole('button', { name: `Edit ${field}` }).click();
  await details.getByLabel(field).fill('43');
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(details.getByText('43', { exact: true })).toBeVisible();
  await details.getByRole('button', { name: `Remove ${field}` }).click();
  await expect(details.getByText('43', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(details.getByText('43', { exact: true })).toBeVisible();
  await expectNoSideScroll(page);

  // It's in the edit form too.
  await page.goto(`${url}/edit`);
  await page.getByLabel(field).fill('44');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(url);
  await expect(details.getByText('44', { exact: true })).toBeVisible();

  // Settings: rename it, then delete it.
  await page.goto('/settings/fields');
  await page.getByRole('button', { name: `Edit ${field}` }).click();
  await page.getByLabel('Field name').fill(`${field} EU`);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`${field} EU`)).toBeVisible();
  await expectNoSideScroll(page);
  await page.getByRole('button', { name: `Delete ${field} EU` }).click();
  await expect(page.getByRole('button', { name: `Delete ${field} EU` })).toHaveCount(0);
  await page.goto(url);
  await expect(details.getByText('44', { exact: true })).toHaveCount(0);
});
