import { expect, test } from '@playwright/test';
import { addPerson, expectNoSideScroll, uniqueName } from './helpers';

test('build a list with and/or rules, save it, then change it', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 7);
  const cities = [`Austin${tag}`, `Dallas${tag}`, `Boston${tag}`];
  const names = ['Ana', 'Dov', 'Bea'].map(uniqueName);
  for (const [i, name] of names.entries()) {
    const url = await addPerson(page, name);
    await page.goto(`${url}/edit`);
    await page.getByLabel('City', { exact: true }).fill(cities[i]!);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(url);
  }

  await page.goto('/lists');
  await page.getByRole('link', { name: 'New smart list' }).click();
  const form = page.getByRole('form', { name: 'Rules' });
  const first = form.getByRole('group', { name: 'Rule 1' });
  await first.getByRole('combobox', { name: 'City', exact: true }).fill(cities[0]!);
  await first.getByRole('button', { name: '+ or…' }).click();
  await first.getByRole('combobox', { name: 'City', exact: true }).nth(1).fill(cities[1]!);
  await form.getByRole('button', { name: '+ and…' }).click();
  await expectNoSideScroll(page);
  await form.getByRole('button', { name: 'Show 2 people' }).click();

  const main = page.getByRole('main');
  await expect(
    page.getByText(`In ${cities[0]} or in ${cities[1]}, and not texted in 60 days`),
  ).toBeVisible();
  await expect(main.getByText(names[0]!.full).first()).toBeVisible();
  await expect(main.getByText(names[1]!.full).first()).toBeVisible();
  await expect(main.getByText(names[2]!.full)).toHaveCount(0);

  await page.getByRole('button', { name: 'Save as a smart list' }).click();
  await page.getByLabel('List name').fill(`Texas ${tag}`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved. It’s under Lists.')).toBeVisible();

  // Drop the second city and save it back to the same list.
  await page.goto('/lists');
  await page.getByRole('link', { name: `Edit the rules of Texas ${tag}` }).click();
  await form.getByRole('button', { name: 'Remove this rule' }).nth(1).click();
  await form.getByRole('button', { name: 'Show 1 person' }).click();
  await page.getByRole('button', { name: `Save changes to “Texas ${tag}”` }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved. It’s under Lists.')).toBeVisible();
  await page.goto('/lists');
  await expect(page.getByRole('link', { name: new RegExp(`^Texas ${tag} ?1$`) })).toBeVisible();
});

test('a rule can use a custom field', async ({ page }) => {
  const name = uniqueName('Vera');
  const field = `Diet ${name.last}`;
  await addPerson(page, name);
  const details = page.locator('#details');
  await details.getByRole('button', { name: '+ Add a detail' }).click();
  const which = details.getByLabel('Which detail');
  if (await which.count()) await which.selectOption({ label: 'New field…' });
  await details.getByLabel('Field name').fill(field);
  await details.getByLabel('Kind').selectOption({ label: 'Text' });
  await details.getByLabel('Value').fill('Vegan');
  await details.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(details.getByText('Vegan')).toBeVisible();

  await page.goto('/people?edit=1');
  const form = page.getByRole('form', { name: 'Rules' });
  await form.getByLabel('What to look at').selectOption({ label: field });
  await form.getByRole('textbox', { name: field, exact: true }).fill('vegan');
  await expectNoSideScroll(page);
  await form.getByRole('button', { name: 'Show 1 person' }).click();
  await expect(page.getByText(`${field} includes “vegan”`)).toBeVisible();
  await expect(page.getByRole('main').getByText(name.full).first()).toBeVisible();
});
