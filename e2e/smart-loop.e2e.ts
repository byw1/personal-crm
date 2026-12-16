import { expect, test } from '@playwright/test';
import { addPerson, openPalette, uniqueName } from './helpers';

test('a promise in a note becomes an open loop, then a reminder', async ({ page }) => {
  const name = uniqueName('Lola');
  await addPerson(page, name);
  await page
    .getByRole('textbox', { name: 'Add a note…' })
    .fill('Great lunch. I’ll send her the deck.');
  await page.getByRole('button', { name: 'Save note' }).click();

  const loops = page.getByTestId('open-loops');
  await expect(loops.getByText(`Send ${name.first} the deck`)).toBeVisible();
  await loops.getByRole('button', { name: /^Remind me/ }).click();
  await expect(page.getByText(/^Reminder set for/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('open-loops')).toHaveCount(0);
  await expect(page.getByText(`Send ${name.first} the deck`)).toBeVisible();
});

test('⌘K runs a bulk command with a preview, and Undo puts it back', async ({ page, isMobile }) => {
  const name = uniqueName('Bulk');
  const company = `Acme${name.last.slice(4)}`;
  const tag = `e2e${name.last.slice(4)}`;
  const url = await addPerson(page, name, { company });

  const dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(`tag everyone at ${company} ${tag}`);
  const row = dialog.getByRole('option', { name: new RegExp(`^Tag 1 person at ${company}`, 'i') });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByText(/^Tagged 1 person at/)).toBeVisible();
  await page.goto(url);
  await expect(page.getByText(tag, { exact: true }).first()).toBeVisible();

  const again = await openPalette(page, isMobile);
  await again.getByRole('combobox').fill(`untag ${tag} from everyone at ${company}`);
  await again.getByRole('option', { name: new RegExp(`^Remove the tag “${tag}”`, 'i') }).click();
  await expect(page.getByText(/^Removed the tag/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.goto(url);
  await expect(page.getByText(tag, { exact: true }).first()).toBeVisible();
});

test('search by meaning finds notes that say it in other words', async ({ page }) => {
  const name = uniqueName('Mina');
  await addPerson(page, name);
  await page
    .getByRole('textbox', { name: 'Add a note…' })
    .fill('Thinking about quitting to start a bakery.');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText('start a bakery')).toBeVisible();

  await page.goto('/people/meaning');
  await page.getByLabel('Your question').fill('Who was thinking about leaving their job?');
  await page.getByLabel('Your question').press('Enter');
  const results = page.getByTestId('meaning-results');
  await expect(results.getByRole('link', { name: name.full })).toBeVisible();
});

test('Settings → Daily loop tidies up, and Circles suggests cadences', async ({ page }) => {
  await page.goto('/settings/loop');
  await expect(page.getByRole('heading', { name: 'Daily loop' })).toBeVisible();
  await page.getByRole('button', { name: 'Tidy up now' }).click();
  await expect(page.getByText(/^(Tidied|Everything was already tidy)/)).toBeVisible();
  await page.goto('/circles');
  await expect(page.getByRole('heading', { name: 'Cadences that fit' })).toBeVisible();
});
