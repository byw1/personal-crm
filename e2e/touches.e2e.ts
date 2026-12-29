import { expect, test } from '@playwright/test';
import { addPerson, isoDay, uniqueName } from './helpers';

test('log a touch with the form and with one tap', async ({ page }) => {
  const name = uniqueName('Barbara');
  await addPerson(page, name, { circle: 'Close' });
  await expect(page.getByText(/No touches logged yet/)).toBeVisible();

  await page.getByRole('radio', { name: 'Called' }).check();
  await page
    .getByRole('textbox', { name: /What did you and Barbara talk about/ })
    .fill('Her new lab');
  await page.getByRole('button', { name: 'Log touch' }).click();
  await expect(page.getByText('Her new lab')).toBeVisible();
  await expect(page.getByText(/No touches logged yet/)).toHaveCount(0);

  // One-tap "Texted" at the top.
  await page.getByRole('button', { name: 'Texted', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Logged a text' })).toBeVisible();

  // Today's "This week" lists them.
  await page.goto('/');
  await expect(page.getByRole('complementary').getByText(name.full).first()).toBeVisible();
});

test('a touch logged in the past makes someone due, and checking in from Today clears it', async ({
  page,
}) => {
  const name = uniqueName('Frances');
  const url = await addPerson(page, name, { circle: 'Inner circle' });
  await page.getByRole('radio', { name: 'Met' }).check();
  await page.getByLabel('On', { exact: true }).fill(isoDay(-60));
  await page.getByRole('button', { name: 'Log touch' }).click();
  await expect(page.getByText(/2 months ago|months? ago|overdue/i).first()).toBeVisible();

  await page.goto('/');
  const due = page.getByRole('listitem').filter({ hasText: name.full });
  await expect(due).toBeVisible();
  // The row changes before the save comes back, and a reload would cut it off.
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.ok());
  await due.getByRole('button', { name: 'Called' }).click();
  // The row stays (dimmed) with Undo until the next visit.
  await expect(due.getByRole('status')).toContainText('Logged a call');
  await saved;
  await page.reload();
  await expect(
    page
      .getByRole('listitem')
      .filter({ hasText: name.full })
      .getByRole('button', { name: 'Called' }),
  ).toHaveCount(0);

  await page.goto(url);
  await expect(
    page
      .getByRole('main')
      .getByText(/today|just now/i)
      .first(),
  ).toBeVisible();
});
