import { expect, test } from '@playwright/test';
import { OWNER } from './helpers';

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('pages send you to sign in, and a wrong password is refused', async ({ page }) => {
    await page.goto('/people');
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password').fill('not the password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('That email and password don’t match.')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel('Password').fill(OWNER.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/);
    await expect(page.getByRole('main')).toBeVisible();
  });

  test('the redirect to sign in carries nothing from the page', async ({ request }) => {
    for (const path of ['/', '/people', '/review', '/people/duplicates', '/companies', '/trash']) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(307);
      expect(await res.text(), path).not.toMatch(/per_[a-z0-9]{10}|co_[a-z0-9]{10}|@example/);
    }
  });

  test('the API refuses exports without a session', async ({ request }) => {
    const res = await request.get('/api/export?format=json', { maxRedirects: 0 });
    expect([302, 303, 307, 401, 403]).toContain(res.status());
  });
});

test('sign out ends the session', async ({ browser, baseURL }) => {
  // Sign in fresh so signing out doesn't end the session other specs use.
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  // Let Today finish loading, or it can cut the next page load short.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('load');

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign out' }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/people');
  await expect(page).toHaveURL(/\/login/);
  await context.close();
});
