import { expect, test, type Page } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

/** Android's Share menu posts a form at the app; this sends the same one. */
async function share(
  page: Page,
  what: { title?: string; text?: string; url?: string; vcf?: string },
) {
  await page.goto('/help');
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await page.evaluate((w) => {
    const form = document.createElement('form');
    form.method = 'post';
    form.enctype = 'multipart/form-data';
    form.action = '/api/share';
    for (const k of ['title', 'text', 'url'] as const) {
      const input = document.createElement('input');
      input.name = k;
      input.value = w[k] ?? '';
      form.append(input);
    }
    if (w.vcf) {
      const input = document.createElement('input');
      input.type = 'file';
      input.name = 'contacts';
      const files = new DataTransfer();
      files.items.add(new File([w.vcf], 'contact.vcf', { type: 'text/x-vcard' }));
      input.files = files.files;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
  }, what);
}

const card = (first: string, last: string, extra = '') =>
  `BEGIN:VCARD\r\nVERSION:2.1\r\nN:${last};${first};;;\r\nFN:${first} ${last}\r\n${extra}END:VCARD\r\n`;

test('share a contact: add them, and fill them in the second time', async ({ page }) => {
  const who = uniqueName('Droid');
  const email = `EMAIL;HOME:${who.last.toLowerCase()}@example.com\r\n`;
  await share(page, { vcf: card(who.first, who.last, email) });
  await expect(page).toHaveURL(/\/share$/);
  await expect(page.getByRole('heading', { name: `Add ${who.full}?` })).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Added 1 person.')).toBeVisible();

  // Dealt with: opening it again doesn't offer it twice.
  await page.goto('/share');
  await expect(page.getByText('Nothing shared yet')).toBeVisible();

  await share(page, { vcf: card(who.first, who.last, `${email}TEL;CELL:+1 512 555 0143\r\n`) });
  await expect(page.getByRole('checkbox')).toBeChecked();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Filled in 1 person you already had.')).toBeVisible();
  await page.getByRole('link', { name: `Open ${who.full}` }).click();
  await expect(page.getByText(/512.*555.*0143/).first()).toBeVisible();
});

test('the same name alone is not merged unless you say so', async ({ page }) => {
  const who = uniqueName('Same');
  await addPerson(page, who);
  // A number nobody else in these tests has: sharing one is a sure match.
  const last4 = 2000 + Math.floor(Math.random() * 8000);
  await share(page, { vcf: card(who.first, who.last, `TEL;CELL:+1 737 555 ${last4}\r\n`) });
  await expect(page.getByText(`Same person as ${who.full}`)).toBeVisible();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
});

test('share a page: it becomes a note on someone', async ({ page }) => {
  const who = uniqueName('Page');
  await addPerson(page, who);
  await share(page, {
    title: 'A trail Ana would like',
    text: 'https://example.com/trail?utm_source=x',
  });
  await page.getByRole('combobox', { name: 'Who it’s about' }).fill(who.full);
  await page.getByRole('option', { name: who.full }).click();
  await page.getByRole('button', { name: 'Save note' }).click();
  await page.getByRole('link', { name: 'Open their page' }).click();
  await expect(page.getByText('A trail Ana would like')).toBeVisible();
  await expect(page.getByText('https://example.com/trail', { exact: true })).toBeVisible();
});

test('share a LinkedIn profile: a new person, filled in', async ({ page }) => {
  await share(page, {
    text: 'Look at this profile https://www.linkedin.com/in/quill-marsh-8a7b6c?utm_source=share',
  });
  await expect(page).toHaveURL(/\/capture\?/);
  await expect(page.getByLabel('First name')).toHaveValue('Quill');
  await expect(page.getByLabel('Last name')).toHaveValue('Marsh');
});

test('a share the phone couldn’t catch says to try again', async ({ request }) => {
  const res = await request.post('/api/share', { multipart: { title: 'x' }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers().location).toBe('/share?problem=read');
});
