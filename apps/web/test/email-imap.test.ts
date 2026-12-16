/**
 * The mailbox reader (server/email/imap.ts) against a real IMAP server in
 * memory: a plain server with INBOX and Sent, and a Gmail-like one with All
 * Mail and thread ids.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ImapFlow } from 'imapflow';
import { createDb, openSqlite, upgradeOpen, emailMessages, touches } from '@crm/db';
import * as m from '../src/server/model/mutations';
import { saveEmailSettings, getEmailState } from '../src/server/email/settings';
import { syncMailbox, testConnection } from '../src/server/email/imap';
import { pendingSuggestions } from '../src/server/model/sync';
import { unansweredEmails } from '../src/server/model/email';

// A scriptable in-memory IMAP server, so the real mailbox reader runs against real IMAP.
const hoodiecrow = createRequire(import.meta.url)('hoodiecrow-imap');
const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);

const d = (n: number) => new Date(Date.now() - n * 3600_000).toUTCString();
const raw = (h: Record<string, string>, body: string) =>
  Object.entries(h)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\r\n') +
  '\r\n\r\n' +
  body.replace(/\n/g, '\r\n');

function start(port: number, storage: unknown, plugins: string[]) {
  const server = hoodiecrow({ plugins, storage, users: { 'me@example.com': { password: 'pw' } } });
  return new Promise<{ close: () => void }>((r) =>
    server.listen(port, () => r({ close: () => server.close() })),
  );
}

describe('IMAP smoke', () => {
  it('reads INBOX and Sent from a plain IMAP server', async () => {
    const storage = {
      INBOX: {
        messages: [
          {
            raw: raw(
              {
                From: 'Sarah Chen <sarah@gmail.com>',
                To: 'me@example.com',
                Subject: 'Coffee?',
                'Message-ID': '<a1@x>',
                Date: d(30),
              },
              'Coffee next week?\n\nSarah Chen\nHead of Design | Figma\n',
            ),
          },
          {
            raw: raw(
              {
                From: 'News <news@shop.com>',
                To: 'me@example.com',
                Subject: 'Sale',
                'Message-ID': '<n1@x>',
                'List-Id': '<list.shop.com>',
                Date: d(20),
              },
              'Buy',
            ),
          },
          {
            raw: raw(
              {
                From: 'Tom Ray <tom@acme.com>',
                To: 'me@example.com',
                Subject: 'Dinner',
                'Message-ID': '<t1@x>',
                Date: d(50),
              },
              'Dinner Friday?',
            ),
          },
        ],
      },
      '': {
        separator: '/',
        folders: {
          Sent: {
            'special-use': '\\Sent',
            messages: [
              {
                raw: raw(
                  {
                    From: 'me@example.com',
                    To: 'Tom <tom@acme.com>',
                    Subject: 'Re: Dinner',
                    'Message-ID': '<t2@x>',
                    'In-Reply-To': '<t1@x>',
                    References: '<t1@x>',
                    Date: d(5),
                  },
                  'Yes!\n\nOn Mon, Tom wrote:\n> Dinner Friday?',
                ),
              },
            ],
          },
        },
      },
    };
    const srv = await start(11143, storage, ['SPECIAL-USE', 'IDLE', 'ID', 'UIDPLUS', 'ENABLE']);
    try {
      const sqlite = openSqlite(':memory:');
      await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
      const db = createDb(sqlite);
      const sarah = m.createPerson(db, { firstName: 'Sarah', lastName: 'Chen', company: 'Stripe' });
      m.addContact(db, sarah, { kind: 'email', value: 'sarah@gmail.com' });
      const tom = m.createPerson(db, { firstName: 'Tom', lastName: 'Ray' });
      m.addContact(db, tom, { kind: 'email', value: 'tom@acme.com' });
      db.$client.prepare('update positions set created_at = 0').run();

      const secret = 's'.repeat(40);
      expect(
        await testConnection({
          host: '127.0.0.1',
          port: 11143,
          user: 'me@example.com',
          password: 'nope',
        }),
      ).toMatchObject({ ok: false });
      expect(
        await testConnection({
          host: '127.0.0.1',
          port: 11143,
          user: 'me@example.com',
          password: 'pw',
        }),
      ).toMatchObject({ ok: true });

      saveEmailSettings(
        db,
        {
          provider: 'other',
          host: '127.0.0.1',
          port: 11143,
          user: 'me@example.com',
          password: 'pw',
          enabled: true,
        },
        secret,
      );
      const r1 = await syncMailbox(db, secret);
      expect(r1).toMatchObject({ ok: true, stored: 3, jobChanges: 1 });
      // Tom's email and your reply are two days apart, so each is its own touch.
      expect(db.select().from(touches).all().length).toBe(3);
      expect(unansweredEmails(db).map((u) => u.subject)).toEqual(['Coffee?']);
      expect(pendingSuggestions(db, 'job_change')[0]!.payload.company).toBe('Figma');

      // Nothing new: nothing read.
      expect(await syncMailbox(db, secret)).toMatchObject({ ok: true, stored: 0, seen: 0 });

      // A new message arrives.
      const c = new ImapFlow({
        host: '127.0.0.1',
        port: 11143,
        secure: false,
        auth: { user: 'me@example.com', pass: 'pw' },
        logger: false,
      });
      await c.connect();
      await c.append(
        'INBOX',
        raw(
          {
            From: 'Tom Ray <tom@acme.com>',
            To: 'me@example.com',
            Subject: 'Re: Dinner',
            'Message-ID': '<t3@x>',
            References: '<t1@x> <t2@x>',
            Date: d(1),
          },
          'See you there',
        ),
      );
      await c.logout();
      const r3 = await syncMailbox(db, secret);
      expect(r3).toMatchObject({ ok: true, stored: 1, seen: 1 });
      expect(
        unansweredEmails(db)
          .map((u) => u.subject)
          .sort(),
      ).toEqual(['Coffee?', 'Re: Dinner']);
    } finally {
      srv.close();
    }
  }, 30_000);

  it('reads Gmail through All Mail with thread ids', async () => {
    const storage = {
      INBOX: { messages: [] },
      '': {
        separator: '/',
        folders: {
          '[Gmail]': {
            flags: ['\\Noselect'],
            folders: {
              'All Mail': {
                'special-use': '\\All',
                messages: [
                  {
                    raw: raw(
                      {
                        From: 'Tom Ray <tom@acme.com>',
                        To: 'me@example.com',
                        Subject: 'Hi',
                        'Message-ID': '<g1@x>',
                        Date: d(3),
                      },
                      'Hi',
                    ),
                  },
                  {
                    raw: raw(
                      {
                        From: 'me@example.com',
                        To: 'tom@acme.com',
                        Subject: 'Re: Hi',
                        'Message-ID': '<g2@x>',
                        Date: d(2),
                      },
                      'Hey',
                    ),
                  },
                ],
              },
            },
          },
        },
      },
    };
    const srv = await start(11144, storage, ['SPECIAL-USE', 'X-GM-EXT-1', 'ID']);
    try {
      const sqlite = openSqlite(':memory:');
      await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
      const db = createDb(sqlite);
      const tom = m.createPerson(db, { firstName: 'Tom', lastName: 'Ray' });
      m.addContact(db, tom, { kind: 'email', value: 'tom@acme.com' });
      const secret = 's'.repeat(40);
      saveEmailSettings(
        db,
        {
          provider: 'other',
          host: '127.0.0.1',
          port: 11144,
          user: 'me@example.com',
          password: 'pw',
          enabled: true,
        },
        secret,
      );
      const r = await syncMailbox(db, secret);
      expect(r).toMatchObject({ ok: true, stored: 2 });
      expect(Object.keys(getEmailState(db).folders)).toEqual(['[Gmail]/All Mail']);
    } finally {
      srv.close();
    }
  }, 30_000);
});
