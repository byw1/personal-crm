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
    ['Companies', /\/companies$/],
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
  // On a phone, Settings also leads to what the header has on a computer.
  await page.goto('/settings');
  await page
    .getByRole('link', { name: 'Import & export' })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/data$/);
});
