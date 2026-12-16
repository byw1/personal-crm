import { expect, type Page } from '@playwright/test';

export const OWNER = {
  name: 'Robin Tester',
  email: 'robin@example.com',
  password: 'correct horse battery',
};

/** What e2e/server.mjs hands the server as CRM_LOCAL_TOKEN, to stand in for the Mac app. */
export const LOCAL_TOKEN = 'e2e-local-token-0123456789abcdef0123456789';

/** A name nobody else in this run uses, so spec files can share one database. */
export function uniqueName(first: string) {
  const tag = Math.random().toString(36).slice(2, 7);
  return { first, last: `Test${tag}`, full: `${first} Test${tag}` };
}

/** Add someone through New person and land on their page. Returns their URL. */
export async function addPerson(
  page: Page,
  name: { first: string; last: string; full: string },
  opts: { company?: string; email?: string; circle?: string } = {},
) {
  await page.goto('/people/new');
  await page.getByLabel('First name').fill(name.first);
  await page.getByLabel('Last name').fill(name.last);
  if (opts.company) await page.getByLabel('Company').fill(opts.company);
  if (opts.email) await page.getByLabel('Email').fill(opts.email);
  if (opts.circle) await page.getByLabel('Circle').selectOption({ label: opts.circle });
  await page.getByRole('button', { name: 'Add person' }).click();
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
  await expect(page).toHaveURL(/\/people\/per_[a-z0-9]+$/);
  return page.url();
}

/** YYYY-MM-DD for today plus `days`, in the browser's time zone. */
export function isoDay(days = 0) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The page fits the screen: nothing pushes it wider than the viewport. */
export async function expectNoSideScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  expect(scroll, `page is ${scroll}px wide on a ${width}px screen`).toBeLessThanOrEqual(width);
}

/** Open ⌘K: the shortcut on a keyboard, the header button on a phone. */
export async function openPalette(page: Page, isMobile = false) {
  const dialog = page.getByRole('dialog', { name: 'Search and commands' });
  await expect(async () => {
    if (isMobile) await page.getByRole('button', { name: 'Search', exact: true }).click();
    else await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  return dialog;
}
