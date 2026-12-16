import { expect, test, type Page } from '@playwright/test';
import { isoDay, uniqueName } from './helpers';

/** Add someone with a company and city through New person. */
async function addAt(
  page: Page,
  name: { first: string; last: string; full: string },
  company: string,
  city: string,
  circle?: string,
) {
  await page.goto('/people/new');
  await page.getByLabel('First name').fill(name.first);
  await page.getByLabel('Last name').fill(name.last);
  await page.getByLabel('Company').fill(company);
  await page.getByLabel('City').fill(city);
  if (circle) await page.getByLabel('Circle').selectOption({ label: circle });
  await page.getByRole('button', { name: 'Add person' }).click();
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
  await expect(page).toHaveURL(/\/people\/per_[a-z0-9]+$/);
  return page.url().split('/').pop()!;
}

test('warm intros, the graph, travel mode and a gathering', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 7);
  const company = `Globex${tag}`;
  const city = `Lakeview${tag}`;
  const ana = uniqueName('Ana');
  const ben = uniqueName('Ben');
  const anaId = await addAt(page, ana, company, city, 'Inner circle');
  await page.getByLabel('On', { exact: true }).fill(isoDay(-3));
  await page.getByRole('button', { name: 'Log touch' }).click();
  await expect(page.getByText(/ago/).first()).toBeVisible();
  await addAt(page, ben, company, city);

  // Warm intros: Ana (close) is "already known" and can introduce Ben.
  await page.goto('/network/intros');
  await expect(page.getByRole('heading', { level: 1, name: 'Warm intros' })).toBeVisible();
  await page.getByLabel('Company, tag or job title').fill(company);
  await page.getByRole('button', { name: 'Find a way in' }).click();
  await expect(page.getByRole('status').filter({ hasText: '2 people match' })).toBeVisible();
  const known = page.locator('section', { hasText: 'You already know' });
  await expect(known.getByRole('link', { name: ana.full })).toBeVisible();
  const warm = page.locator('section', { hasText: 'Warm intros (1)' });
  await expect(warm.getByRole('link', { name: ben.full })).toBeVisible();
  await warm.getByText('Draft the ask').click();
  await expect(warm.getByRole('textbox')).toHaveValue(new RegExp(`connect with ${ben.full}`));

  // The graph around Ana shows her link to Ben.
  await page.goto(`/network?focus=${anaId}`);
  await expect(
    page.getByRole('heading', { level: 1, name: `${ana.full}’s network` }),
  ).toBeVisible();
  await expect(page.getByRole('group', { name: new RegExp(`around ${ana.full}`) })).toBeVisible();
  await expect(
    page.locator('section', { hasText: 'Links (1)' }).getByText(`both at ${company}`),
  ).toBeVisible();

  // Travel mode: both live there; save the trip, then remove it with undo.
  await page.goto('/network/places');
  await page.getByLabel('Where to').fill(city);
  await page.getByLabel('Arrive').fill('2099-03-05');
  await page.getByLabel('Leave').fill('2099-03-08');
  await page.getByRole('button', { name: /Who.s there/ }).click();
  const travel = page.locator('#travel');
  await expect(travel.getByRole('link', { name: ana.full })).toBeVisible();
  await expect(travel.getByRole('link', { name: ben.full })).toBeVisible();
  await travel.getByText('Draft a text').first().click();
  await expect(travel.getByRole('textbox').first()).toHaveValue(/I'll be in .* Mar 5–8/);
  await travel.getByRole('button', { name: 'Save this trip' }).click();
  await expect(travel.getByText('Trip saved')).toBeVisible();
  const coming = page.locator('section', { hasText: 'Coming up' });
  await expect(coming.getByText(city)).toBeVisible();

  // A gathering in that city: both picked, invite drafted, logged in one tap.
  await page.goto(`/network/gather?city=${encodeURIComponent(city)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Plan a gathering' })).toBeVisible();
  const group = page.locator('section', { hasText: 'Your group' });
  await expect(group.getByRole('link', { name: ana.full, exact: true })).toBeVisible();
  await expect(group.getByRole('link', { name: ben.full, exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Brunch' }).click();
  await page.getByLabel('When').fill('Sunday');
  await expect(page.getByLabel('Group invite')).toHaveValue(/small brunch Sunday/);
  await page.getByRole('button', { name: 'We got together: log it' }).click();
  await expect(page.getByText('Logged for 2 people.').first()).toBeVisible();
  await page.goto(`/people/${anaId}`);
  await expect(page.getByText(/brunch/i).first()).toBeVisible();

  // Clean up the trip so other runs see an empty Coming up.
  await page.goto('/network/places');
  await page
    .locator('section', { hasText: 'Coming up' })
    .locator('li', { hasText: city })
    .getByRole('button', { name: 'Remove this trip' })
    .click();
  await expect(page.getByText('Trip removed.')).toBeVisible();
});

test('gift ideas come from notes, with a reminder in one tap', async ({ page }) => {
  const name = uniqueName('Gia');
  await page.goto('/people/new');
  await page.getByLabel('First name').fill(name.first);
  await page.getByLabel('Last name').fill(name.last);
  await page.getByRole('button', { name: 'Add person' }).click();
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();

  const [, month, day] = isoDay(3).split('-').map(Number) as [number, number, number];
  await page.getByRole('button', { name: 'Add a birthday or date' }).click();
  await page.getByLabel('Month').selectOption(String(month));
  await page.getByLabel('Day', { exact: true }).fill(String(day));
  await page.getByRole('complementary').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/^Birthday/).first()).toBeVisible();
  await page.getByRole('textbox', { name: 'Add a note…' }).fill('Really into natural wine lately.');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText('Really into natural wine lately.').first()).toBeVisible();

  await page.goto('/network/occasions?days=14');
  await expect(page.getByRole('heading', { level: 1, name: 'Gifts & dates' })).toBeVisible();
  const card = page.locator('section', { hasText: name.full });
  await expect(card.getByText('Wine', { exact: true })).toBeVisible();
  await expect(card.getByText('“Really into natural wine lately.”')).toBeVisible();
  await card.getByRole('button', { name: 'Remind me to get a gift' }).click();
  await expect(card.getByRole('button', { name: 'Reminder added' })).toBeVisible();
});
