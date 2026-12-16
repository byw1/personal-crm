import { expect, test, type Page } from '@playwright/test';
import { addPerson, expectNoSideScroll, isoDay, uniqueName } from './helpers';

/** Someone in a circle, last texted 45 days ago, with a phone number: due. */
async function addDuePerson(page: Page, first: string) {
  const name = uniqueName(first);
  await page.goto('/people/new');
  await page.getByLabel('First name').fill(name.first);
  await page.getByLabel('Last name').fill(name.last);
  await page.getByLabel('Phone').fill('+1 555 010 2030');
  await page.getByLabel('Circle').selectOption({ label: 'Inner circle' });
  await page.getByRole('button', { name: 'Add person' }).click();
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
  const url = page.url();
  await page.getByLabel('On', { exact: true }).fill(isoDay(-45));
  await page.getByRole('button', { name: 'Log touch' }).click();
  await expect(page.getByText(/ago/).first()).toBeVisible();
  return { name, url, id: url.split('/').pop()! };
}

test('send a text from the batch screen, with Undo', async ({ page }) => {
  // Opening Messages (an sms: link) can't happen in a test browser: stop the
  // navigation but let the page's own click handler run.
  await page.addInitScript(() =>
    document.addEventListener(
      'click',
      (e) => {
        if ((e.target as Element | null)?.closest?.('a[href^="sms:"]')) e.preventDefault();
      },
      true,
    ),
  );
  const { name, url, id } = await addDuePerson(page, 'Tessa');

  await page.goto(`/send?person=${id}`);
  const card = page.getByTestId('send-card');
  await expect(card.getByRole('link', { name: name.full })).toBeVisible();
  await expectNoSideScroll(page);
  const box = card.getByRole('textbox', { name: `Text to ${name.first}` });
  await expect(box).not.toBeEmpty();
  await box.fill(`Hey ${name.first}, coffee this week?`);
  const send = card.getByRole('link', { name: 'Send →' });
  await expect(send).toHaveAttribute('href', /^sms:\+15550102030\?&body=Hey%20/);
  await send.click();
  await expect(page.getByText(`Logged a text to ${name.first}.`)).toBeVisible();

  // Undo puts the card back and removes the logged text.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(`Took back the text to ${name.first}.`)).toBeVisible();
  await expect(card.getByRole('link', { name: name.full })).toBeVisible();

  // Send for real this time; it shows on their page.
  await card.getByRole('link', { name: 'Send →' }).click();
  await expect(page.getByText(`Logged a text to ${name.first}.`)).toBeVisible();
  await page.goto(url);
  await expect(page.getByText('coffee this week?').first()).toBeVisible();
});

test('plan the week and approve it', async ({ page }) => {
  const { name } = await addDuePerson(page, 'Pia');
  await page.goto('/');
  await page.getByRole('link', { name: /Plan the week|This week’s plan/ }).click();
  await expect(page.getByRole('heading', { name: 'Plan the week' })).toBeVisible();
  // A plan made before this person was added may be saved: start over.
  await page.getByRole('button', { name: 'Start over' }).click();
  const row = page.getByRole('link', { name: name.full });
  await expect(row).toBeVisible();
  await expectNoSideScroll(page);
  await page.getByRole('button', { name: 'Approve week' }).click();
  await expect(page.getByText('✓ Approved.')).toBeVisible();
});

test('texts settings save, and a reply can be tried out', async ({ page }) => {
  const name = uniqueName('Rhea');
  await addPerson(page, name);
  await page.goto('/settings/texts');
  await expect(page.getByRole('heading', { name: 'Texts & plan' })).toBeVisible();
  const mac = page.getByRole('checkbox', { name: /Send texts from Messages on my Mac/ });
  await mac.check();
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByText('Saved.').first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('checkbox', { name: /Send texts from Messages on my Mac/ }),
  ).toBeChecked();
  // Leave it off for the other specs.
  await page.getByRole('checkbox', { name: /Send texts from Messages on my Mac/ }).uncheck();
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByText('Saved.').first()).toBeVisible();

  await page.getByRole('textbox', { name: 'A reply to try' }).fill(`called ${name.full}`);
  await page.getByRole('button', { name: 'See what it would do' }).click();
  await expect(page.getByText(`Logged a call with ${name.full}.`)).toBeVisible();
});

test('a digest button link that is forged or expired says so', async ({ page }) => {
  await page.goto('/act/not-a-real-token');
  await expect(page.getByRole('heading', { name: 'This link has expired' })).toBeVisible();
});
