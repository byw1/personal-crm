import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { OWNER } from './helpers';

test('first run: create the account, then land on import', async ({ page }, info) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup/);
  await expect(page.getByRole('heading', { name: /Welcome to/ })).toBeVisible();

  await page.getByLabel('Your name').fill(OWNER.name);
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  // Too short: stays on setup. Wait for the answer: React resets the form
  // when it arrives, which would wipe a password typed before then.
  await expect(page).toHaveURL(/\/setup/);
  await expect(page.getByText('Use at least 10 characters.')).toBeVisible();

  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(
    page.getByRole('heading', { name: 'Bring in the people you already know' }),
  ).toBeVisible();

  // Setup can't be run a second time.
  await page.goto('/setup');
  await expect(page).not.toHaveURL(/\/setup/);

  mkdirSync('e2e/.auth', { recursive: true });
  await page
    .context()
    .storageState({ path: `e2e/.auth/${info.project.name.replace(/-setup$/, '')}.json` });
});
