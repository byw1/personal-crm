import { expect, test, type Page } from '@playwright/test';
import { addPerson, expectNoSideScroll, LOCAL_TOKEN, OWNER, uniqueName } from './helpers';

/**
 * Passwords, recovery, the security log, key expiry and private people. Runs
 * after every other spec (playwright.config.ts), because a new password signs
 * their shared session out. Puts the usual password back at the end.
 */
test.describe.configure({ mode: 'serial' });

const SECOND = 'a different long password';
const THIRD = 'yet another long password';

async function signIn(page: Page, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Signed in, and done with the move to the first page (another goto would cut it off). */
async function expectSignedIn(page: Page) {
  // /passkey-setup moves itself on when the browser has no Face ID or Touch ID.
  await expect(page).not.toHaveURL(/\/login|\/passkey-setup/);
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
}

async function change(page: Page, from: string, to: string) {
  await page.goto('/settings/sign-in');
  await page.getByLabel('Current password').fill(from);
  await page.getByLabel('New password').fill(to);
  await page.getByRole('button', { name: 'Change password' }).click();
}

test('a new device is asked about, and changing the password signs it out', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, OWNER.password);
  await expectSignedIn(page);
  // Never asked about yourself.
  await page.goto('/settings/sign-in');
  await expect(page.getByRole('heading', { name: 'Signed-in devices' })).toBeVisible();

  const other = await browser.newContext({ baseURL });
  const stranger = await other.newPage();
  await signIn(stranger, OWNER.password);
  await expectSignedIn(stranger);

  // Other specs signed in from fresh browsers too, so answer the newest one.
  await page.goto('/');
  const card = page.locator('#new-device');
  await expect(card).toContainText('signed in with your password');
  await card.getByRole('button', { name: 'No, sign it out' }).first().click();
  await expect(page.getByText('That device is signed out.')).toBeVisible();
  await stranger.goto('/people');
  await expect(stranger).toHaveURL(/\/login/);

  await signIn(stranger, OWNER.password);
  await expectSignedIn(stranger);
  await change(page, 'not my password', SECOND);
  await expect(page.getByText('That isn’t your current password.')).toBeVisible();
  await change(page, OWNER.password, SECOND);
  await expect(page.getByText('Password changed.')).toBeVisible();
  await stranger.goto('/people');
  await expect(stranger).toHaveURL(/\/login/);
  await page.goto('/people');
  await expect(page).toHaveURL(/\/people/);
  await other.close();
});

test('forgotten password: a saved code, then one from the machine', async ({ page, request }) => {
  await signIn(page, SECOND);
  await expectSignedIn(page);
  await page.goto('/settings/sign-in');
  await page.getByRole('button', { name: /Make (recovery|new) codes/ }).click();
  const shown = page.getByRole('list', { name: 'Recovery codes' }).locator('li');
  await expect(shown).toHaveCount(10);
  const codes = await shown.allInnerTexts();
  await expectNoSideScroll(page);

  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  // Bringing something into view must not slide the card sideways.
  await page.getByText('I don’t have a code').click();
  expect(await page.getByRole('main').evaluate((el) => el.scrollLeft)).toBe(0);
  await page.getByLabel('Code').fill('AAAA-BBBB-CCCC');
  await page.getByLabel('New password').fill(THIRD);
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('That code is wrong, already used or too old.')).toBeVisible();
  await page.getByLabel('Code').fill(codes[0]!.toLowerCase());
  await page.getByLabel('New password').fill(THIRD);
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('Your new password is set')).toBeVisible();
  await expect(page.getByText('9 of 10 left')).toBeVisible();

  // What Reset Password… in the Mac app does.
  expect((await request.post('/api/local/password/code')).status()).toBe(404);
  const res = await request.post('/api/local/password/code', {
    headers: { authorization: `Bearer ${LOCAL_TOKEN}` },
  });
  const { code } = await res.json();
  await page.context().clearCookies();
  await page.goto(`/recover#code=${code}`);
  await expect(page.getByLabel('Code')).toHaveValue(code);
  await expect(page).toHaveURL(/\/recover$/);
  await page.getByLabel('New password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('Your new password is set')).toBeVisible();

  await page.goto('/settings/sign-in/activity');
  const log = page.getByRole('main');
  await expect(log).toContainText('Password reset with a code · from the machine it runs on');
  await expect(log).toContainText('Wrong recovery code');
  await expectNoSideScroll(page);
});

test('a private person is hidden from a key, and the key can be renewed', async ({
  page,
  request,
}) => {
  await signIn(page, OWNER.password);
  await expectSignedIn(page);
  await page.goto('/settings/integrations');
  await page.getByLabel('New key for').fill('Expiry test');
  await page.getByRole('radio', { name: '30 days' }).click();
  await page.getByRole('button', { name: 'Make key' }).click();
  const key = (await page.getByTestId('new-api-key').textContent())!.trim();
  await expect(page.getByText('expires in 30 days')).toBeVisible();
  await page.getByRole('button', { name: 'Renew' }).click();
  await expect(page.getByText('Renewed “Expiry test”.')).toBeVisible();

  const headers = { authorization: `Bearer ${key}` };
  const name = uniqueName('Hush');
  const url = await addPerson(page, name);
  const path = `/api/v1/people/${url.split('/').at(-1)}`;
  expect((await request.get(path, { headers })).status()).toBe(200);
  await page.getByRole('button', { name: 'Make private' }).click();
  await expect(page.getByRole('button', { name: 'Private', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect((await request.get(path, { headers })).status()).toBe(404);

  await page.goto('/settings/integrations');
  await expect(page.getByRole('list', { name: 'Private people' })).toContainText(name.full);
  await expectNoSideScroll(page);
  await page.goto('/settings/sign-in/activity?show=keys');
  await expect(page.getByRole('main')).toContainText('Key used · Expiry test');

  await page.goto(url);
  await page.getByRole('button', { name: 'Private', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Make private' })).toBeVisible();
  expect((await request.get(path, { headers })).status()).toBe(200);
  await page.goto('/settings/integrations');
  await page.getByRole('button', { name: 'Revoke' }).first().click();
  await expect(page.getByText('No keys yet.')).toBeVisible();
});
