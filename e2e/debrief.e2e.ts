import { expect, test } from '@playwright/test';
import { addPerson, expectNoSideScroll, uniqueName } from './helpers';

// AI assist is off in these runs, so the built-in rules sort each debrief.

test('debrief someone by talking it through (typed here), then save it to their page', async ({
  page,
}) => {
  const name = uniqueName('Odette');
  const url = await addPerson(page, name);
  const id = url.split('/').pop()!;

  await page.getByRole('link', { name: 'Debrief with Odette' }).click();
  await expect(page).toHaveURL(new RegExp(`/debrief\\?person=${id}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Debrief' })).toBeVisible();
  await expectNoSideScroll(page);

  await page
    .getByRole('textbox', { name: /What you said/ })
    .fill('Dinner at Nopa. She got the Figma job and starts in March. Follow up in 2 weeks');
  await page.getByRole('button', { name: 'Sort it out' }).click();

  const card = page.getByRole('listitem', { name: name.full });
  await expect(card).toBeVisible();
  await expect(card.getByText('Follow up with Odette')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Keep what you said/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save all' }).click();
  await expect(page.getByText(/Saved: logged the touch, 1 note, 1 reminder/).first()).toBeVisible();

  await page.getByRole('link', { name: `${name.full} →` }).click();
  await expect(page.getByText(/got the Figma job/).first()).toBeVisible();
  await expect(page.getByText('Follow up with Odette').first()).toBeVisible();
});

test('paste meeting notes: speakers are matched and each gets the notes', async ({ page }) => {
  const a = uniqueName('Philippa');
  const b = uniqueName('Quentin');
  await addPerson(page, a);
  const bUrl = await addPerson(page, b);

  await page.goto('/debrief');
  await page.getByRole('tab', { name: 'Paste meeting notes' }).click();
  await page.getByRole('textbox', { name: 'Meeting' }).fill('Roadmap sync');
  await page
    .getByRole('textbox', { name: 'Transcript or notes' })
    .fill(
      `${a.full}: we shipped the beta last week\n${b.full}: I'll send the pricing doc\nZed Stranger: thanks all`,
    );
  await page.getByRole('button', { name: 'Sort it out' }).click();

  await expect(page.getByRole('listitem', { name: a.full })).toBeVisible();
  await expect(page.getByRole('listitem', { name: b.full })).toBeVisible();
  // Someone who isn't here (often you) is left out unless you say otherwise.
  await expect(page.getByRole('combobox', { name: 'Who is Zed Stranger?' })).toHaveValue('skip');
  await page.getByRole('button', { name: 'Save all' }).click();
  await expect(page.getByText(/Saved: logged the touch, 1 note/).first()).toBeVisible();

  // The note lives on the first person and mentions the second, so both timelines show it.
  await page.goto(bUrl);
  await expect(page.getByText(/send the pricing doc/).first()).toBeVisible();
});

test('meeting notes sent in wait on Today until sorted', async ({ page }) => {
  const name = uniqueName('Rosalind');
  await addPerson(page, name);
  const res = await page.request.post('/api/capture/transcript', {
    data: {
      title: 'Coffee chat notes',
      text: `${name.full}: I'm moving to Lisbon in June`,
      from: 'Granola',
    },
  });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.people.map((p: { name: string }) => p.name)).toEqual([name.full]);

  await page.goto('/');
  const row = page.getByRole('listitem').filter({ hasText: 'Coffee chat notes' });
  await expect(row).toBeVisible();
  await row.getByRole('link', { name: 'Sort notes' }).click();
  await expect(page.getByText('Meeting notes', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sort it out' }).click();
  await expect(page.getByRole('listitem', { name: name.full })).toBeVisible();
  await page.getByRole('button', { name: 'Save all' }).click();
  await expect(page.getByText(/Saved:/).first()).toBeVisible();

  // Sorted: no longer waiting on Today, and logged in This week.
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sort notes' })).toHaveCount(0);
  await expect(page.getByRole('complementary').getByText(name.full).first()).toBeVisible();
});
