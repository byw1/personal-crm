import { expect, test, type Page } from '@playwright/test';
import { addPerson, expectNoSideScroll, uniqueName } from './helpers';

/** A real photo made in the page, so the browser can open and shrink it. */
async function photo(page: Page, width: number, height: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w!;
      c.height = h!;
      const x = c.getContext('2d')!;
      const g = x.createLinearGradient(0, 0, w!, h!);
      g.addColorStop(0, '#c2410c');
      g.addColorStop(1, '#fde68a');
      x.fillStyle = g;
      x.fillRect(0, 0, w!, h!);
      return c.toDataURL('image/jpeg', 0.9).split(',')[1]!;
    },
    [width, height],
  );
  return Buffer.from(b64, 'base64');
}

const pdf = {
  name: 'Menu.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n%%EOF'),
};

test('add photos and files to a person, open them, remove and undo', async ({ page }) => {
  await addPerson(page, uniqueName('Phil'));
  const card = page.locator('#files');
  await card
    .getByLabel('Files to add')
    .setInputFiles([
      { name: 'Lake.jpg', mimeType: 'image/jpeg', buffer: await photo(page, 4000, 3000) },
      pdf,
      { ...pdf, name: `${'A long name that keeps going '.repeat(4)}.pdf` },
      { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<script>1</script>') },
    ]);
  await expect(card.getByRole('link', { name: 'Menu.pdf' })).toBeVisible();
  const lake = card.getByRole('img', { name: 'Lake.jpg' });
  await expect(lake).toBeVisible();
  await expect
    .poll(() => lake.evaluate((i: HTMLImageElement) => Math.max(i.naturalWidth, i.naturalHeight)))
    .toBe(480);
  await expectNoSideScroll(page);

  // The photo was made smaller on the way in; the page can't run as one.
  const href = await card.getByRole('link', { name: 'Lake.jpg' }).getAttribute('href');
  const size = await page.evaluate(async (u) => {
    const b = await createImageBitmap(await (await fetch(u!)).blob());
    return [b.width, b.height];
  }, href);
  expect(size).toEqual([2560, 1920]);
  const html = await page.request.get(
    (await card.getByRole('link', { name: 'page.html' }).getAttribute('href'))!,
  );
  expect(html.headers()['content-disposition']).toMatch(/^attachment/);
  expect(html.headers()['content-security-policy']).toContain("script-src 'none'");

  await card.getByRole('button', { name: 'Remove Menu.pdf' }).click();
  await expect(card.getByRole('link', { name: 'Menu.pdf' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card.getByRole('link', { name: 'Menu.pdf' })).toBeVisible();

  // Signed out, nothing opens.
  const out = await page
    .context()
    .browser()!
    .newContext({
      storageState: { cookies: [], origins: [] },
    });
  const res = await out.request.get(new URL(href!, page.url()).href);
  expect(res.status()).toBe(401);
  await out.close();
});

test('attach files while writing a note, and to a note already there', async ({ page }) => {
  await addPerson(page, uniqueName('Nora'));
  const form = page.locator('#note-form');
  await form.getByRole('textbox', { name: 'Add a note…' }).fill('Dinner at the lake');
  await form
    .getByLabel('Files for the new note')
    .setInputFiles([pdf, { ...pdf, name: 'Wrong one.pdf' }]);
  await form.getByRole('button', { name: 'Don’t attach Wrong one.pdf' }).click();
  await form.getByRole('button', { name: 'Save note' }).click();

  const note = page.getByRole('article').filter({ hasText: 'Dinner at the lake' });
  await expect(note.getByRole('link', { name: 'Menu.pdf' })).toBeVisible();
  await expect(form.getByText('Menu.pdf')).toHaveCount(0);
  await note.getByLabel('Files for this note').setInputFiles({ ...pdf, name: 'Bill.pdf' });
  await expect(note.getByRole('link', { name: 'Bill.pdf' })).toBeVisible();
  await expect(note.getByRole('link', { name: 'Wrong one.pdf' })).toHaveCount(0);
  await expect(page.locator('#files').getByText('on a note').first()).toBeVisible();
  await expectNoSideScroll(page);

  await page.goto('/data');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Everything with files/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  expect(await download.failure()).toBeNull();
});
