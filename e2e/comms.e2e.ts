import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { uniqueName } from './helpers';

/**
 * Comms installs the CRM as an app by URL and calls it with signed requests.
 * This spec plays Comms: it connects with a made-up signing secret, then
 * closes a conversation the way Comms would and checks the CRM shows it.
 */
const SECRET = `cps_e2e_${'a'.repeat(32)}`;

function sign(body: string) {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')}`;
}

async function asComms(request: APIRequestContext, body: unknown) {
  const raw = JSON.stringify(body);
  return request.post('/api/comms', {
    data: raw,
    headers: {
      'content-type': 'application/json',
      'comms-signature': sign(raw),
      'comms-app-url': 'http://comms.example',
    },
  });
}

test('connect Comms, then a closed conversation lands on the person', async ({ page, request }) => {
  // The manifest is public: it's what Comms reads when installing by URL.
  const manifest = await request.get('/api/comms');
  expect(manifest.ok()).toBe(true);
  expect(await manifest.json()).toMatchObject({ id: 'personal-crm', category: 'crm' });

  await page.goto('/settings/comms');
  await expect(page.getByRole('heading', { name: 'Connect in three steps' })).toBeVisible();
  await expect(page.getByText(/localhost:\d+\/api\/comms/).first()).toBeVisible();
  await page.getByLabel('Signing secret from Comms').fill('not-a-secret');
  await page.getByRole('button', { name: /Connect|Replace secret/ }).click();
  await expect(page.getByRole('status').filter({ hasText: /doesn’t look like/ })).toBeVisible();
  await page.getByLabel('Signing secret from Comms').fill(SECRET);
  await page.getByRole('button', { name: /Connect|Replace secret/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  // Unsigned requests are refused.
  const unsigned = await request.post('/api/comms', { data: { type: 'test' } });
  expect(unsigned.status()).toBe(401);

  const test = await asComms(request, { type: 'test', settings: {} });
  expect(test.ok()).toBe(true);
  expect((await test.json()).ok).toBe(true);

  // Comms closes a conversation with someone new.
  const name = uniqueName('Coco');
  const phone = `+1415${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
  const contactId = `con_${name.last}`;
  const subject = {
    contactId,
    name: name.full,
    company: 'Blue Bottle',
    emails: [],
    phones: [phone],
  };
  const up = await asComms(request, { type: 'crm.upsertContact', settings: {}, subject });
  expect(up.ok()).toBe(true);
  const { externalId, url, created } = await up.json();
  expect(created).toBe(true);
  expect(url).toMatch(/\/people\/per_/);

  const now = Date.now();
  const logged = await asComms(request, {
    type: 'crm.logConversation',
    settings: {},
    externalId,
    log: {
      conversationId: `cnv_${name.last}`,
      number: 7,
      subject: 'Catering order',
      status: 'closed',
      url: 'http://comms.example/c/7',
      startedAt: new Date(now - 120_000).toISOString(),
      endedAt: new Date(now - 60_000).toISOString(),
      messages: [
        {
          at: new Date(now - 120_000).toISOString(),
          direction: 'inbound',
          author: name.first,
          text: 'Can you do 40 coffees Friday?',
        },
        {
          at: new Date(now - 60_000).toISOString(),
          direction: 'outbound',
          author: 'Robin',
          text: 'Yes, see you then',
        },
      ],
    },
  });
  expect(logged.ok()).toBe(true);

  // The person page shows them, the touch, and a way back to Comms.
  await page.goto(`/people/${externalId}`);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();
  await expect(page.getByText('Can you do 40 coffees Friday?')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Comms #7' })).toHaveAttribute(
    'href',
    'http://comms.example/c/7',
  );
  await expect(page.getByRole('link', { name: /Open in Comms/ })).toHaveAttribute(
    'href',
    `http://comms.example/people/${contactId}`,
  );

  // The Comms sidebar card knows when you were last in touch.
  const card = await asComms(request, { type: 'lookup', settings: {}, subject });
  const lookup = await card.json();
  expect(lookup.cards[0].title).toBe(name.full);
  expect(lookup.cards[0].fields).toContainEqual({ label: 'Last in touch', value: '1 min ago' });

  // A rename here is picked up by Comms.
  const pulled = await asComms(request, { type: 'crm.pullContacts', settings: {}, cursor: null });
  const names = (await pulled.json()).contacts.map((c: { name: string }) => c.name);
  expect(names).toContain(name.full);

  await page.goto('/settings/comms');
  await expect(page.getByTestId('comms-status')).toContainText('Last heard from Comms');
});
