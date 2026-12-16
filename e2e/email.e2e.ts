import { expect, test } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

const TOKEN = 'e2e-local-token-0123456789abcdefghijklmnop';

test('emails with someone are logged, unanswered ones wait, and a new job is spotted', async ({
  page,
  request,
}) => {
  const name = uniqueName('Sarah');
  const tag = name.last.toLowerCase();
  const url = await addPerson(page, name, { company: 'Stripe', email: `${tag}@stripe.com` });

  // What the Mac app (or the mailbox reader) hands over. Dated after the job was
  // typed in, since an older email can't overrule it.
  const now = Date.now();
  const res = await request.post('/api/local/email/sync', {
    headers: { authorization: `Bearer ${TOKEN}` },
    data: {
      me: ['robin@example.com'],
      emails: [
        {
          messageId: `<intro-${tag}@mail>`,
          from: { email: `${tag}@stripe.com`, name: name.full },
          to: [{ email: 'robin@example.com' }],
          subject: 'Intro to Ana?',
          text: `Could you introduce me to Ana?\n\n${name.first}`,
          date: new Date(now).toISOString(),
        },
        {
          messageId: `<new-${tag}@mail>`,
          from: { email: `${tag}@figma.com`, name: name.full },
          to: [{ email: 'robin@example.com' }],
          subject: 'New job news',
          text: `Some news!\n\n${name.full}\nHead of Design | Figma`,
          date: new Date(now + 1_000).toISOString(),
        },
        {
          messageId: `<stranger-${tag}@mail>`,
          from: { email: 'stranger@example.org', name: 'Nobody Here' },
          to: [{ email: 'robin@example.com' }],
          subject: 'Not kept',
          date: new Date(now + 1_000).toISOString(),
        },
      ],
    },
  });
  expect(res.ok()).toBe(true);
  expect(await res.json()).toMatchObject({ stored: 1, logged: 1, jobChanges: 1 });

  await page.goto(url);
  const main = page.getByRole('main');
  // The email card, and the touch it logged.
  const card = main.locator('section').filter({ hasText: 'Waiting on your reply' });
  await expect(card.getByText('Intro to Ana?').first()).toBeVisible();
  await expect(main.getByText(/wrote: Intro to Ana\?/).first()).toBeVisible();

  // The job change banner: update in one tap.
  const banner = main.getByRole('status').filter({ hasText: 'may have moved to Figma' });
  await expect(banner).toContainText('Head of Design');
  await banner.getByRole('button', { name: 'Update job' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Updated their job' })).toBeVisible();
  await expect(main.getByText('may have moved to Figma')).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Figma' }).first()).toBeVisible();
  await expect(
    page.locator('#talk-next').getByText('Congratulate them on the new job at Figma'),
  ).toBeVisible();

  // Today points at what's waiting; the Email page lists it.
  await page.goto('/');
  await page.getByRole('link', { name: /waiting on your reply/ }).click();
  await expect(page).toHaveURL(/\/email$/);
  const row = page.getByRole('listitem').filter({ hasText: name.full });
  await expect(row).toContainText('Intro to Ana?');
  await row.getByRole('button', { name: 'No reply needed' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'no reply needed' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: name.full })).toHaveCount(0);
});

test('Settings → Email explains a failed connection', async ({ page }) => {
  await page.goto('/settings/email');
  await expect(page.getByRole('heading', { name: 'Email' }).first()).toBeVisible();
  await page.getByLabel('Email provider').selectOption({ label: 'Other (IMAP)' });
  await page.getByLabel('Your email address').fill('robin@example.com');
  await page.getByLabel('IMAP server').fill('127.0.0.1');
  await page.getByLabel('Port').fill('1');
  await page.getByLabel('App password').fill('not-a-real-password');
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText(/refused the connection/)).toBeVisible();
  await expect(page.getByText('Off', { exact: true })).toBeVisible();
});
