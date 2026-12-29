import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { closeSync, openSync, readdirSync, readSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { addPerson, expectNoSideScroll, OWNER, uniqueName } from './helpers';

/** Settings → Backups: a second folder, a test restore, and encrypting everything. */
test('backups in two places, tested, then encrypted and back', async ({ page }, info) => {
  test.setTimeout(120_000);
  const data = join('e2e', '.data', info.project.name.split('-')[0]!);
  const secondDir = resolve(data, 'second');
  const header = () => {
    const fd = openSync(join(data, 'crm.sqlite'), 'r');
    const head = Buffer.alloc(15);
    readSync(fd, head, 0, 15, 0);
    closeSync(fd);
    return head.toString('latin1');
  };
  const name = uniqueName('Vera');
  const url = await addPerson(page, name);

  await page.goto('/settings/backups');
  await page.getByLabel('Second folder (optional)').fill(secondDir);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByText(/in both folders/).first()).toBeVisible();
  expect(readdirSync(secondDir).length).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Test now' }).click();
  await expect(page.getByText(/nothing damaged/)).toHaveCount(2);

  // Turn it on: the key, its last four characters, the password.
  const section = page.locator('#encryption');
  await section.getByRole('button', { name: 'Set up encryption' }).click();
  const key = (await section.getByTestId('recovery-key').innerText()).trim();
  expect(key).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  await section.getByLabel(/last four characters/).fill('????');
  await section.getByLabel('Your password').fill(OWNER.password);
  await section.getByRole('button', { name: 'Encrypt my data' }).click();
  await expect(section.getByText(/aren’t the last four/)).toBeVisible();
  await expect(section.getByTestId('recovery-key')).toHaveText(key);
  expect(header()).toBe('SQLite format 3');

  await section.getByLabel(/last four characters/).fill(key.slice(-4));
  await section.getByLabel('Your password').fill(OWNER.password);
  await section.getByRole('button', { name: 'Encrypt my data' }).click();
  await expect(section.getByText(/Your data is encrypted/)).toBeVisible({ timeout: 30_000 });
  expect(header()).not.toBe('SQLite format 3');
  // The backups from before were locked too, in both folders.
  for (const dir of [join(data, 'backups'), secondDir]) {
    expect(readdirSync(dir).filter((f) => f.endsWith('.sqlite'))).toEqual([]);
  }
  await expectNoSideScroll(page);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations).toEqual([]);

  // Everything still works, reading and writing.
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
  await addPerson(page, uniqueName('Wanda'));
  await page.goto('/settings/backups');
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByText('Backed up.')).toBeVisible();
  await page.getByRole('button', { name: 'Test now' }).click();
  await expect(page.getByText('It restores.')).toBeVisible();

  // The key can be seen again, but only with the password.
  await section.getByRole('button', { name: 'Show recovery key' }).click();
  await section.getByLabel('Your password').fill('not the password');
  await section.getByRole('button', { name: 'Show it' }).click();
  await expect(section.getByText('That isn’t your password.')).toBeVisible();
  await section.getByLabel('Your password').fill(OWNER.password);
  await section.getByRole('button', { name: 'Show it' }).click();
  await expect(section.getByTestId('recovery-key')).toHaveText(key);

  // Restoring a locked backup needs no typing here, and stays encrypted.
  await page.getByRole('button', { name: 'Restore', exact: true }).first().click();
  await page.getByRole('button', { name: 'Restore this backup' }).click();
  await expect(page.getByText(/Restored from/)).toBeVisible({ timeout: 30_000 });
  expect(header()).not.toBe('SQLite format 3');

  await section.getByRole('button', { name: 'Turn off', exact: true }).click();
  await section.getByLabel('Your password').fill(OWNER.password);
  await section.getByRole('button', { name: 'Turn off encryption' }).click();
  await expect(section.getByRole('button', { name: 'Set up encryption' })).toBeVisible({
    timeout: 30_000,
  });
  expect(header()).toBe('SQLite format 3');
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
});
