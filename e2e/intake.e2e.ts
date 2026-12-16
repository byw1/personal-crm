import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { uniqueName } from './helpers';

const QR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'vcard-qr.png');

test('scanning a badge QR fills in a new person and plans follow-ups', async ({ page }) => {
  await page.goto('/scan');
  await expect(page.getByRole('heading', { level: 1, name: 'Scan a card or badge' })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(QR);
  await expect(page.getByRole('status').filter({ hasText: 'Read from the QR code' })).toBeVisible();
  await expect(page.getByLabel('First name')).toHaveValue('Avery');
  await expect(page.getByLabel('Last name')).toHaveValue('Quill');
  await expect(page.getByLabel('Company')).toHaveValue('Scanworks');
  await expect(page.getByLabel('Email')).toHaveValue('avery@scanworks.example');
  await expect(page.getByRole('checkbox', { name: /Plan follow-ups/ })).toBeChecked();
  // A unique last name, so reruns don't collide.
  const name = uniqueName('Avery');
  await page.getByLabel('Last name').fill(name.last);
  await page.getByRole('button', { name: 'Add person' }).click();
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();

  await page.goto('/follow-ups');
  const coming = page.locator('section', { hasText: 'Coming up' });
  await expect(coming.getByRole('listitem').filter({ hasText: name.full })).toHaveCount(3);
  await coming
    .getByRole('listitem')
    .filter({ hasText: name.full })
    .first()
    .getByRole('button', { name: 'Stop' })
    .click();
  await expect(page.getByText(`Stopped follow-ups for ${name.full}.`)).toBeVisible();
  await expect(coming.getByRole('listitem').filter({ hasText: name.full })).toHaveCount(0);
});

test('event mode adds people fast, tags them, and shows on Today', async ({ page }) => {
  const event = `Testcon ${Math.random().toString(36).slice(2, 7)}`;
  await page.goto('/events');
  await page.getByLabel('Event name').fill(event);
  await page.getByRole('button', { name: 'Start event mode' }).click();
  await expect(page.getByRole('heading', { level: 1, name: `Event mode: ${event}` })).toBeVisible();

  const a = uniqueName('Jess');
  await page.getByLabel('First name').fill(a.first);
  await page.getByLabel('Last name').fill(a.last);
  await page.getByLabel('A few words to remember them by').fill('climber, moving to Austin');
  await page.getByRole('button', { name: 'Add and next' }).click();
  await expect(page.getByRole('status').filter({ hasText: `Added ${a.full}` })).toBeVisible();
  // Ready for the next one: fields cleared.
  await expect(page.getByLabel('First name')).toHaveValue('');
  await expect(page.getByRole('link', { name: a.full }).last()).toBeVisible();

  const b = uniqueName('Omar');
  await page.getByLabel('First name').fill(b.first);
  await page.getByLabel('Last name').fill(b.last);
  await page.getByLabel('First name').press('Enter');
  await expect(page.getByRole('status').filter({ hasText: `Added ${b.full}` })).toBeVisible();

  await page.goto('/');
  await expect(
    page.getByRole('link', { name: new RegExp(`Event mode is on: ${event}, 2 people`) }),
  ).toBeVisible();

  await page.goto('/events');
  await page.getByRole('button', { name: 'End event' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Event mode' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: event });
  await expect(row).toContainText('2 people');
  await row.getByRole('link', { name: 'People' }).click();
  await expect(page.getByText(a.full)).toBeVisible();
  await expect(page.getByText(b.full)).toBeVisible();
});
