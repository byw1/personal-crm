import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  contactMethods,
  createDb,
  eq,
  openSqlite,
  people,
  personTags,
  tags,
  touches,
  touchPeople,
  upgradeOpen,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import {
  signCommsPayload,
  verifyCommsSignature,
  type CommsSubject,
  type ConversationLog,
} from '../src/server/comms/protocol';
import {
  commsContactFor,
  commsCounts,
  conversationBody,
  findPersonForSubject,
  logCommsConversation,
  lookupForComms,
  pullCommsContacts,
  splitName,
  upsertCommsContact,
} from '../src/server/comms/sync';
import { commsSecret, commsState, saveCommsSecret } from '../src/server/comms/settings';
import { commsManifest, handleCommsRequest } from '../src/server/comms/handler';

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const BASE = 'http://crm.test';
const APP_SECRET = 'x'.repeat(48);
const SECRET = 'cps_test_secret_0123456789abcdef';

const subject = (over: Partial<CommsSubject> = {}): CommsSubject => ({
  contactId: 'con_1',
  name: 'Sarah Lindqvist',
  company: 'Figma',
  emails: [],
  phones: ['+15125550100'],
  ...over,
});

const log = (over: Partial<ConversationLog> = {}): ConversationLog => ({
  conversationId: 'cnv_1',
  number: 42,
  subject: 'Order question',
  status: 'closed',
  url: 'http://comms.test/c/cnv_1',
  startedAt: '2026-12-10T10:00:00.000Z',
  endedAt: '2026-12-10T10:05:00.000Z',
  messages: [
    { at: '2026-12-10T10:00:00.000Z', direction: 'inbound', author: 'Sarah', text: 'Hi there!' },
    { at: '2026-12-10T10:01:00.000Z', direction: 'note', author: 'Alex', text: 'internal' },
    { at: '2026-12-10T10:05:00.000Z', direction: 'outbound', author: 'Alex', text: 'Hello Sarah' },
  ],
  ...over,
});

const touchesOf = (personId: string) =>
  db
    .select({ id: touches.id, kind: touches.kind, body: touches.body, at: touches.occurredAt })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(eq(touchPeople.personId, personId))
    .all();

describe('signatures', () => {
  it('accepts a fresh signature and refuses tampering, other secrets and old ones', () => {
    const body = '{"type":"test"}';
    const now = 1_800_000_000;
    const header = signCommsPayload(SECRET, body, now);
    expect(verifyCommsSignature(SECRET, body, header, now)).toBe(true);
    expect(verifyCommsSignature(SECRET, body + ' ', header, now)).toBe(false);
    expect(verifyCommsSignature('cps_other', body, header, now)).toBe(false);
    expect(verifyCommsSignature(SECRET, body, header, now + 301)).toBe(false);
    expect(verifyCommsSignature(SECRET, body, null, now)).toBe(false);
    expect(verifyCommsSignature(SECRET, body, 't=abc,v1=00', now)).toBe(false);
  });
});

describe('Comms → CRM', () => {
  it('splits names sensibly', () => {
    expect(splitName('Sarah Lindqvist', 'x')).toEqual({
      firstName: 'Sarah',
      lastName: 'Lindqvist',
    });
    expect(splitName('Mary Ann  Smith', 'x')).toEqual({ firstName: 'Mary Ann', lastName: 'Smith' });
    expect(splitName('Cher', 'x')).toEqual({ firstName: 'Cher', lastName: null });
    expect(splitName(null, '+15125550100')).toEqual({ firstName: '+15125550100', lastName: null });
  });

  it('adds someone new, tags them Comms and links their contact', () => {
    const res = upsertCommsContact(db, subject({ emails: ['sarah@figma.com'] }), {}, BASE);
    expect(res.created).toBe(true);
    expect(res.url).toBe(`${BASE}/people/${res.externalId}`);
    const p = db.select().from(people).where(eq(people.id, res.externalId)).get()!;
    expect(p.firstName).toBe('Sarah');
    expect(p.lastName).toBe('Lindqvist');
    expect(p.source).toBe('comms');
    const tagNames = db
      .select({ name: tags.name })
      .from(personTags)
      .innerJoin(tags, eq(tags.id, personTags.tagId))
      .where(eq(personTags.personId, p.id))
      .all()
      .map((t) => t.name);
    expect(tagNames).toEqual(['Comms']);
    expect(commsContactFor(db, p.id)).toBe('con_1');
    expect(commsCounts(db).linked).toBe(1);

    // Again: same person, not a second one.
    const again = upsertCommsContact(db, subject(), {}, BASE);
    expect(again).toMatchObject({ externalId: p.id, created: false });
    expect(db.select().from(people).all()).toHaveLength(1);
  });

  it('finds people by email or by phone in any format, and only adds what they lack', () => {
    const a = m.createPerson(db, { firstName: 'Ana', email: 'Ana@Example.com' });
    const b = m.createPerson(db, { firstName: 'Ben', phone: '(512) 555-0199' });
    expect(
      findPersonForSubject(
        db,
        subject({ contactId: null, phones: [], emails: ['ana@example.com'] }),
      ),
    ).toBe(a);
    expect(
      findPersonForSubject(db, subject({ contactId: null, phones: ['+1 512-555-0199'] })),
    ).toBe(b);
    expect(
      findPersonForSubject(db, subject({ contactId: null, phones: ['+15125550000'] })),
    ).toBeNull();

    const res = upsertCommsContact(
      db,
      subject({
        contactId: 'con_b',
        phones: ['+15125550199', '+15125550111'],
        emails: ['ben@x.com'],
      }),
      {},
      BASE,
    );
    expect(res).toMatchObject({ externalId: b, created: false });
    const values = db
      .select({ v: contactMethods.value })
      .from(contactMethods)
      .where(eq(contactMethods.personId, b))
      .all()
      .map((r) => r.v)
      .sort();
    expect(values).toEqual(['(512) 555-0199', '+15125550111', 'ben@x.com']);
  });

  it('ignores people in the trash and refuses to add when that is switched off', () => {
    const p = m.createPerson(db, { firstName: 'Gone', phone: '+15125550100' });
    m.updatePerson(db, p, { deletedAt: new Date() });
    expect(findPersonForSubject(db, subject({ contactId: null }))).toBeNull();
    expect(() => upsertCommsContact(db, subject(), { createPeople: false }, BASE)).toThrow(
      /turned off/,
    );
  });

  it('logs a closed conversation once as a text touch, skipping internal notes', () => {
    const { externalId } = upsertCommsContact(db, subject(), {}, BASE);
    const now = new Date('2026-12-16T00:00:00Z');
    const first = logCommsConversation(db, externalId, log(), {}, now);
    expect(first.touchId).toBeTruthy();
    const list = touchesOf(externalId);
    expect(list).toHaveLength(1);
    expect(list[0]!.kind).toBe('text');
    expect(list[0]!.at.toISOString()).toBe('2026-12-10T10:05:00.000Z');
    expect(list[0]!.body).toContain('[Comms #42](http://comms.test/c/cnv_1)');
    expect(list[0]!.body).toContain('**Them:** Hi there!');
    expect(list[0]!.body).toContain('**Alex:** Hello Sarah');
    expect(list[0]!.body).not.toContain('internal');
    const p = db.select().from(people).where(eq(people.id, externalId)).get()!;
    expect(p.lastTouchAt?.toISOString()).toBe('2026-12-10T10:05:00.000Z');

    // A retry of the same stretch doesn't log twice.
    expect(logCommsConversation(db, externalId, log(), {}, now).skipped).toBe('already');
    expect(touchesOf(externalId)).toHaveLength(1);
    expect(commsCounts(db).logged).toBe(1);

    // Turned off, or nothing said: nothing logged.
    expect(
      logCommsConversation(
        db,
        externalId,
        log({ conversationId: 'cnv_2' }),
        { logConversations: 'off' },
        now,
      ).skipped,
    ).toBe('off');
    expect(
      logCommsConversation(db, externalId, log({ conversationId: 'cnv_3', messages: [] }), {}, now)
        .skipped,
    ).toBe('empty');
    expect(
      logCommsConversation(db, 'per_missing', log({ conversationId: 'cnv_4' }), {}, now).skipped,
    ).toBe('gone');
  });

  it('never logs a touch in the future', () => {
    const { externalId } = upsertCommsContact(db, subject(), {}, BASE);
    const now = new Date('2026-12-01T00:00:00Z');
    logCommsConversation(db, externalId, log(), {}, now);
    expect(touchesOf(externalId)[0]!.at.toISOString()).toBe(now.toISOString());
  });

  it('keeps long conversations short', () => {
    const messages = Array.from({ length: 40 }, (_, i) => ({
      at: `2026-12-10T10:${String(i).padStart(2, '0')}:00.000Z`,
      direction: 'inbound' as const,
      author: 'S',
      text: 'y'.repeat(600),
    }));
    const body = conversationBody(log({ messages }));
    expect(body).toContain('40 messages');
    expect(body).toContain('… 10 earlier');
    expect(body.split('\n').filter((l) => l.startsWith('- **'))).toHaveLength(30);
    expect(body).toContain('…');
  });
});

describe('CRM → Comms', () => {
  it('sends only linked people changed since the cursor, with their current company', () => {
    const now = new Date();
    const { externalId: linked } = upsertCommsContact(db, subject(), {}, BASE);
    m.createPerson(db, { firstName: 'Unlinked', phone: '+15125550123' });

    const first = pullCommsContacts(db, null, {}, BASE, now);
    expect(first.contacts.map((c) => c.externalId)).toEqual([linked]);
    expect(first.contacts[0]).toMatchObject({
      name: 'Sarah Lindqvist',
      company: 'Figma',
      phones: ['+15125550100'],
      url: `${BASE}/people/${linked}`,
    });
    expect(first.hasMore).toBe(false);

    // Nothing changed: nothing sent.
    const second = pullCommsContacts(db, first.cursor, {}, BASE, now);
    expect(second.contacts).toEqual([]);

    // A rename shows up next time.
    const later = new Date(Date.now() + 5);
    while (Date.now() < later.getTime()) {
      /* let the clock move so updated_at is newer */
    }
    m.updatePerson(db, linked, { firstName: 'Sara' });
    const third = pullCommsContacts(db, first.cursor, {}, BASE, now);
    expect(third.contacts.map((c) => c.name)).toEqual(['Sara Lindqvist']);

    expect(pullCommsContacts(db, null, { pullContacts: false }, BASE, now).contacts).toEqual([]);
  });

  it('pages through many people without repeats, even when they changed in the same instant', () => {
    const at = new Date();
    for (let i = 0; i < 230; i++) {
      upsertCommsContact(
        db,
        subject({
          contactId: `con_${i}`,
          name: `P ${i}`,
          phones: [`+1512555${String(i).padStart(4, '0')}`],
        }),
        {},
        BASE,
      );
    }
    // Same updated_at for everyone, like a bulk edit.
    db.update(people).set({ updatedAt: at }).run();
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const res = pullCommsContacts(db, cursor, {}, BASE, new Date(at.getTime() + 1000));
      res.contacts.forEach((c) => {
        expect(seen.has(c.externalId)).toBe(false);
        seen.add(c.externalId);
      });
      cursor = res.cursor;
      pages++;
      if (!res.hasMore) break;
    }
    expect(seen.size).toBe(230);
    expect(pages).toBe(3);
  });
});

describe('the card in Comms', () => {
  it('shows circle, last touch, what to bring up, and nothing for strangers', () => {
    const { externalId } = upsertCommsContact(db, subject(), {}, BASE);
    m.addTalkingPoint(db, externalId, 'Ask about the Lisbon trip');
    const none = lookupForComms(
      db,
      subject({ contactId: null, phones: ['+19999999999'] }),
      {},
      BASE,
    );
    expect(none.cards).toEqual([]);

    const res = lookupForComms(db, subject(), {}, BASE);
    expect(res.cards).toHaveLength(1);
    const card = res.cards[0]!;
    expect(card.title).toBe('Sarah Lindqvist');
    expect(card.url).toBe(`${BASE}/people/${externalId}`);
    expect(card.fields).toContainEqual({ label: 'Last in touch', value: 'Never' });
    expect(card.fields).toContainEqual({ label: 'Company', value: 'Figma' });
    expect(card.items).toEqual([{ title: 'Ask about the Lisbon trip' }]);
    expect(res.summary).toContain('Ask about the Lisbon trip');

    expect(lookupForComms(db, subject(), { showCard: false }, BASE).cards).toEqual([]);
  });
});

describe('the endpoint', () => {
  async function call(body: unknown, opts: { secret?: string; header?: string } = {}) {
    const raw = JSON.stringify(body);
    const req = new Request(`${BASE}/api/comms`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'comms-signature': opts.header ?? signCommsPayload(opts.secret ?? SECRET, raw),
        'comms-app-url': 'http://comms.test/',
      },
      body: raw,
    });
    const res = await handleCommsRequest(req, { db, appSecret: APP_SECRET, baseUrl: BASE });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  it('serves a manifest Comms accepts', async () => {
    const res = await handleCommsRequest(new Request(`${BASE}/api/comms`), {
      db,
      appSecret: APP_SECRET,
      baseUrl: BASE,
    });
    const manifest = (await res.json()) as ReturnType<typeof commsManifest>;
    expect(manifest.id).toMatch(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/);
    expect(manifest.category).toBe('crm');
    expect(manifest.capabilities).toEqual(['lookup', 'crm']);
    expect('remote' in manifest).toBe(false); // Comms uses the URL it fetched
    for (const f of manifest.settings) {
      expect(f.key).toMatch(/^[a-zA-Z][a-zA-Z0-9_]*$/);
      if (f.type === 'select') expect(f.options?.length).toBeGreaterThan(0);
    }
  });

  it('refuses everything until connected, and bad signatures after', async () => {
    expect((await call({ type: 'test' })).status).toBe(401);
    saveCommsSecret(db, SECRET, APP_SECRET);
    expect(commsSecret(db, APP_SECRET)).toBe(SECRET);
    expect((await call({ type: 'test' }, { secret: 'cps_wrong_secret_000000' })).status).toBe(401);
    expect((await call({ type: 'test' }, { header: 't=1,v1=00' })).status).toBe(401);
    const ok = await call({ type: 'test' });
    expect(ok.status).toBe(200);
    expect(ok.json.ok).toBe(true);
    expect(commsState(db).commsUrl).toBe('http://comms.test');
    expect(commsState(db).lastType).toBe('test');
  });

  it('runs a whole close-a-conversation round trip', async () => {
    saveCommsSecret(db, SECRET, APP_SECRET);
    const up = await call({ type: 'crm.upsertContact', settings: {}, subject: subject() });
    expect(up.status).toBe(200);
    const personId = up.json.externalId as string;
    const logged = await call({
      type: 'crm.logConversation',
      settings: {},
      externalId: personId,
      log: log(),
    });
    expect(logged).toEqual({ status: 200, json: { ok: true } });
    expect(touchesOf(personId)).toHaveLength(1);
    const card = await call({ type: 'lookup', settings: {}, subject: subject() });
    expect((card.json.cards as unknown[]).length).toBe(1);
    const pulled = await call({ type: 'crm.pullContacts', settings: {}, cursor: null });
    expect((pulled.json.contacts as unknown[]).length).toBe(1);

    const refused = await call({
      type: 'crm.upsertContact',
      settings: { createPeople: false },
      subject: subject({ contactId: 'con_new', phones: ['+14155550000'], name: 'New' }),
    });
    expect(refused.status).toBe(422);
    expect(commsState(db).lastError).toMatch(/turned off/);
    expect((await call({ type: 'nope' })).status).toBe(400);
  });
});
