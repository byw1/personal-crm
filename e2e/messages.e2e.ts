import { expect, test, type Page } from '@playwright/test';
import { LOCAL_TOKEN, addPerson, uniqueName } from './helpers';

/**
 * Messages & Calls: what the Mac app sends to /api/local/comms/sync shows up
 * as touches, in Waiting on you, and as texts to save on Suggestions.
 */

async function send(page: Page, data: unknown) {
  const res = await page.request.post('/api/local/comms/sync', {
    headers: { authorization: `Bearer ${LOCAL_TOKEN}` },
    data,
  });
  expect(res.ok()).toBe(true);
  return res.json();
}

test('the local API refuses a missing or wrong token', async ({ page }) => {
  const res = await page.request.post('/api/local/comms/sync', {
    headers: { authorization: 'Bearer nope' },
    data: {},
  });
  expect(res.status()).toBe(404);
});

test('texts log touches and unanswered ones wait on you', async ({ page }) => {
  const name = uniqueName('Wendy');
  const email = `${name.last.toLowerCase()}@example.com`;
  const url = await addPerson(page, name, { email });
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const yesterday = new Date(Date.now() - 86400_000);
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `${yesterday.getFullYear()}-${p(yesterday.getMonth() + 1)}-${p(yesterday.getDate())}`;

  const r = await send(page, {
    days: [
      {
        handle: email.toUpperCase(),
        day,
        channel: 'message',
        inbound: 2,
        outbound: 3,
        // Without a time the day counts as its last minute, which just after
        // midnight is later than the message an hour ago: already answered.
        firstOutAt: yesterday.toISOString(),
      },
    ],
    threads: [{ handle: email, lastInAt: hourAgo, lastInPreview: 'Lunch tomorrow?' }],
  });
  expect(r.touches).toBe(1);

  await page.goto(url);
  await expect(page.getByText('From Messages: 3 sent, 2 received.')).toBeVisible();

  await page.goto('/');
  const waiting = page.locator('section', {
    has: page.getByRole('heading', { name: 'Waiting on you', exact: true }),
  });
  await expect(waiting.getByText(name.full)).toBeVisible();
  await expect(waiting.getByText('“Lunch tomorrow?”')).toBeVisible();
  await expect(waiting.getByRole('link', { name: 'Reply' })).toHaveAttribute(
    'href',
    `sms:${email}`,
  );

  await page.goto('/waiting');
  await expect(page.getByRole('heading', { level: 1, name: 'Waiting on you' })).toBeVisible();
  await page.getByRole('button', { name: `Done with ${name.full}` }).click();
  await expect(page.getByText(name.full)).toHaveCount(0);
});

test('a note texted to yourself is saved from Suggestions', async ({ page }) => {
  const name = uniqueName('Jess');
  await addPerson(page, name);
  const text = `Coffee with ${name.full}`;
  const r = await send(page, {
    captures: [{ id: `guid-${name.last}`, at: new Date().toISOString(), text }],
  });
  expect(r.captures).toBe(1);

  await page.goto('/suggestions');
  await expect(page.getByRole('heading', { name: /Texts to your CRM/ })).toBeVisible();
  const captures = page.locator('#capture');
  await expect(captures.getByLabel('Quick capture')).toHaveValue(text);
  // The preview found them (the line names someone already here).
  await expect(captures.getByLabel(/^Who is Jess/)).toBeVisible();
  await captures.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#capture')).toHaveCount(0);
});

test('Sort circles for me opens from Circles', async ({ page }) => {
  await page.goto('/circles');
  await page.getByRole('link', { name: 'Sort circles for me' }).click();
  await page.waitForURL(/\/circles\/suggest$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sort circles for me' })).toBeVisible();
});
