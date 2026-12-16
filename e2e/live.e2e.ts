import { expect, test } from '@playwright/test';
import { addPerson, isoDay, uniqueName } from './helpers';

test('live sync: a touch logged in one tab shows up in another without reloading', async ({
  page,
  context,
}) => {
  const name = uniqueName('Lena');
  const url = await addPerson(page, name, { circle: 'Close' });

  const other = await context.newPage();
  await other.goto(url);
  await expect(other.getByText(/No touches logged yet/)).toBeVisible();

  await page.getByRole('button', { name: 'Texted', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Logged a text' })).toBeVisible();

  // The other tab hears about it and refreshes itself.
  await expect(other.getByText(/No touches logged yet/)).toHaveCount(0, { timeout: 15_000 });
  await expect(other.getByText(/Last in touch/)).toBeVisible();
  await other.close();
});

test('offline: a tap is saved on the device and syncs when the connection is back', async ({
  page,
  context,
}) => {
  const name = uniqueName('Otto');
  const url = await addPerson(page, name, { circle: 'Inner circle' });
  await page.getByRole('radio', { name: 'Met' }).check();
  await page.getByLabel('On', { exact: true }).fill(isoDay(-60));
  await page.getByRole('button', { name: 'Log touch' }).click();
  await expect(page.getByText(/Last in touch/)).toBeVisible();

  await page.goto('/');
  const due = page.getByRole('listitem').filter({ hasText: name.full });
  await expect(due).toBeVisible();

  await context.setOffline(true);
  await due.getByRole('button', { name: 'Called' }).click();
  // Shown at once, and kept for later.
  await expect(due.getByRole('status')).toContainText('Logged a call');
  await expect(due.getByRole('status')).toContainText('will sync');
  const pill = page.getByTestId('connection-pill');
  await expect(pill).toContainText('Offline');
  await expect(pill).toContainText('1 change will sync');

  await context.setOffline(false);
  await expect(pill).toContainText(/Synced 1 change/, { timeout: 20_000 });

  // It really landed, once, dated when it was tapped.
  await page.goto(url);
  await expect(
    page
      .getByRole('main')
      .getByText(/Last in touch (today|just now)/i)
      .first(),
  ).toBeVisible();
});

test('optimistic: ticking off a reminder hides it before the server answers', async ({ page }) => {
  const name = uniqueName('Opal');
  await addPerson(page, name);
  const title = `Send Opal the book ${name.last}`;
  await page.getByRole('button', { name: '+ Add a reminder' }).click();
  await page.getByLabel('Reminder', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  await page.getByRole('button', { name: 'Add reminder' }).click();
  const done = page.getByRole('button', { name: `Done: ${title}` });
  await expect(done).toBeVisible();

  // Hold the server's answer back: the row still changes at once.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/*', async (route) => {
    if (route.request().method() === 'POST' && route.request().headers()['next-action']) {
      await held;
    }
    await route.continue();
  });
  await done.click();
  await expect(page.getByText(title).locator('xpath=..')).toContainText('Done');
  await expect(done).toHaveCount(0);
  release();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  // And the save does land.
  await page.reload();
  await expect(page.getByRole('button', { name: `Done: ${title}` })).toHaveCount(0);
});

test('offline: a page opened before still opens, marked as a saved copy', async ({
  page,
  context,
}) => {
  const name = uniqueName('Sven');
  const url = await addPerson(page, name);
  const path = new URL(url).pathname;
  // The service worker takes over this tab, then saves the page on the next visit.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(async (p) => !!(await caches.match(new URL(p, location.href).href)), path),
    )
    .toBe(true);

  await context.setOffline(true);
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
  const pill = page.getByTestId('connection-pill');
  await expect(pill).toContainText(/Offline · saved/);

  // A page never opened on this device says so instead of a browser error.
  await page.goto('/people/per_neveropenedanywhere00');
  await expect(page.getByRole('heading', { name: 'Can’t reach your CRM' })).toBeVisible();

  await context.setOffline(false);
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
  await expect(pill).toHaveCount(0);
});

test('signing out deletes the pages saved for offline use', async ({ browser, baseURL }) => {
  // A separate sign-in, so the shared test session isn't ended.
  const ctx = await browser.newContext({ baseURL, storageState: undefined });
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.evaluate(async () => {
    const c = await caches.open('pages-v1');
    await c.put('/x', new Response('saved'));
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => caches.has('pages-v1'))).toBe(false);
  await ctx.close();
});
