import { expect, test } from '@playwright/test';
import { addPerson, expectNoSideScroll, uniqueName } from './helpers';

const PAGES = [
  '/',
  '/people',
  '/companies',
  '/lists',
  '/circles',
  '/review',
  '/insights',
  '/data',
  '/import',
  '/trash',
  '/settings',
  '/settings/menu',
  '/settings/backups',
  '/settings/region',
  '/settings/photos',
  '/help',
  '/people/new',
  '/scan',
  '/events',
  '/follow-ups',
];

test('every main page fits the screen and loads without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const url = await addPerson(page, uniqueName('Layla'), {
    company: 'A Very Long Company Name Incorporated International',
  });
  for (const path of [
    ...PAGES,
    url.replace(/^https?:\/\/[^/]+/, ''),
    `${url.replace(/^https?:\/\/[^/]+/, '')}/edit`,
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    await expect(page.getByRole('main')).toBeVisible();
    await expectNoSideScroll(page);
  }
  expect(errors).toEqual([]);
});

test('the navigation reaches every section', async ({ page, isMobile }) => {
  await page.goto('/');
  const sections: [string, RegExp][] = [
    ['People', /\/people$/],
    [isMobile ? 'Lists' : 'Smart lists', /\/lists$/],
    ['Settings', /\/settings$/],
    ['Today', /\/$/],
  ];
  for (const [label, url] of sections) {
    await page
      .getByRole('link', { name: label, exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page).toHaveURL(url);
  }
  // Everything that isn't pinned is under More.
  await page.getByRole('button', { name: 'More' }).filter({ visible: true }).click();
  await page
    .getByRole('link', { name: 'Import & export' })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/data$/);
});

test('the menu can be rearranged, and stays that way', async ({ page, isMobile }) => {
  await page.goto('/settings/menu');
  const rows = page.getByRole('list', { name: 'In your menu' }).getByRole('listitem');
  await expect(rows).toHaveCount(4);
  await page.getByRole('button', { name: 'Add Network to the menu' }).click();
  await expect(rows.nth(4)).toContainText('Network');
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Move Network up' }).click();
  }
  await expect(rows.nth(1)).toContainText('Network');

  // Drag the first row below the second.
  const handle = rows.nth(0).getByTitle('Drag to reorder');
  const from = (await handle.boundingBox())!;
  const to = (await rows.nth(1).boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(rows.nth(0)).toContainText('Network');

  const nav = page.getByRole('navigation', { name: isMobile ? 'Sections' : 'Main' });
  await expect(nav.getByRole('link').first()).toHaveText('Network');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(rows.nth(0)).toContainText('Network');
  await expect(nav.getByRole('link').first()).toHaveText('Network');

  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(rows).toHaveCount(4);
  await expect(nav.getByRole('link').first()).toHaveText('Today');
});

test('a narrow window moves what does not fit under More', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The phone has its own tab bar.');
  await page.goto('/settings/menu');
  for (const name of ['Waiting on you', 'Import & export', 'Plan the week', 'Suggestions']) {
    await page.getByRole('button', { name: `Add ${name} to the menu` }).click();
  }
  await page.setViewportSize({ width: 800, height: 800 });
  await expectNoSideScroll(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Suggestions' })).toHaveCount(0);
  await nav.getByRole('button', { name: /^More/ }).click();
  await nav.getByRole('link', { name: 'Suggestions' }).click();
  await expect(page).toHaveURL(/\/suggestions$/);
  await page.goto('/settings/menu');
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0);
  await page.waitForLoadState('networkidle');
});
