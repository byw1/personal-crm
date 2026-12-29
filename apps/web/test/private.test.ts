import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  createDb,
  emailMessages,
  emailPeople,
  openSqlite,
  people,
  searchIndex,
  eq,
  upgradeOpen,
  webhookDeliveries,
  type Database,
} from '@crm/db';

vi.mock('server-only', () => ({}));
let db: Database;
vi.mock('../src/server/db', () => ({ db: () => db }));
vi.mock('../src/server/session', () => ({ currentUser: async () => null }));

const m = await import('../src/server/model/mutations');
const { createField, setFieldValue } = await import('../src/server/model/fields');
const { handleApi } = await import('../src/server/platform/api');
const { handleMcpBody, MCP_TOOL_NAMES } = await import('../src/server/platform/mcp');
const { openApiSpec } = await import('../src/server/platform/openapi');
const { processEvents } = await import('../src/server/platform/runner');
const { createWebhook } = await import('../src/server/platform/webhooks');
const priv = await import('../src/server/platform/private');
const capture = await import('../src/server/capture');
const comms = await import('../src/server/comms/sync');
const touchRoute = await import('../src/app/api/capture/touch/route');

const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));
const KEY = { id: 'k', name: 'test', scope: 'write' as const };

/** In every field of the private person, so any leak shows. */
const SECRET = 'Zephyrine';
let hidden: string;
let ana: string;
const ids: Record<string, string> = {};

async function api(method: string, path: string, body: Record<string, unknown> = {}) {
  const u = new URL(path, 'http://crm.test/');
  const res = handleApi(db, {
    method,
    path: u.pathname.split('/').filter(Boolean),
    query: u.searchParams,
    body,
    origin: 'http://crm.test',
    key: KEY,
  });
  return { status: res.status, text: await res.text() };
}

async function tool(name: string, args: Record<string, unknown> = {}) {
  const res = handleMcpBody(db, 'write', {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  return JSON.stringify(await res.json());
}

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
  createWebhook(db, { url: 'http://127.0.0.1:9/hook' });
  processEvents(db);

  ana = m.createPerson(db, { firstName: 'Ana', lastName: 'Lopez', circleId: null });
  hidden = m.createPerson(db, { firstName: SECRET, lastName: 'Quill', company: 'Acme' });
  priv.setPersonPrivate(db, hidden, true);
  m.addContact(db, hidden, { kind: 'email', value: 'zephyrine@quill.test' });
  m.updatePerson(db, hidden, { cadenceDays: 1, city: 'Oslo', summary: `${SECRET} is private` });
  db.update(people)
    .set({ lastTouchAt: new Date(Date.now() - 40 * 86_400_000) })
    .where(eq(people.id, hidden))
    .run();
  m.addPersonTags(db, [hidden, ana], ['friend']);
  ids.note = m.createNote(db, { personId: hidden, body: `${SECRET} got engaged` });
  ids.mention = m.createNote(db, { personId: ana, body: `Dinner with @[${SECRET}](${hidden})` });
  ids.plain = m.createNote(db, { personId: ana, body: 'Likes climbing' });
  ids.touch = m.logTouch(db, { personIds: [hidden], kind: 'call', body: `Rang ${SECRET}` });
  ids.group = m.logTouch(db, {
    personIds: [ana, hidden],
    kind: 'meet',
    body: `Dinner, ${SECRET} hosted`,
  });
  ids.own = m.logTouch(db, { personIds: [ana], kind: 'text', body: 'Hello Ana' });
  ids.reminder = m.addReminder(db, {
    personId: hidden,
    title: `Send ${SECRET} the deck`,
    dueOn: '2020-01-01',
    repeat: 'none',
  });
  m.addTalkingPoint(db, hidden, `${SECRET}'s move`);
  const diet = createField(db, { name: 'Diet' });
  setFieldValue(db, hidden, diet, `Vegan like all of ${SECRET}’s family`);
  setFieldValue(db, ana, diet, 'Vegan on weekdays');
});

describe('private people', () => {
  it('search finds other people’s custom fields for a key, and never theirs', async () => {
    const all = searchIndex(db, 'vegan').map((h) => h.parentId);
    expect(all.sort()).toEqual([ana, hidden].sort());
    const { text } = await api('GET', 'search?q=vegan');
    expect(text).toContain('Vegan');
    expect(text).toContain(ana);
    expect(text).not.toContain(hidden);
  });

  it('no read route shows them, or anything that involves them', async () => {
    // Every GET route in the API description, with ids that point at them.
    const spec = openApiSpec('http://crm.test') as { paths: Record<string, object> };
    const paths = Object.entries(spec.paths)
      .filter(([, ops]) => 'get' in ops)
      .map(([p]) => p.replace(/^\/(api\/v1\/)?/, '').replace(/\{[^}]+\}/g, hidden));
    const more = [
      'people?q=zephyrine',
      'people?due=due',
      'people?circle=Inner&archived=true',
      'people/lookup?email=zephyrine@quill.test',
      'people/lookup?name=Zephyrine%20Quill',
      `people/${hidden}/notes`,
      `people/${hidden}/touches`,
      `people/${ana}`,
      `people/${ana}/notes`,
      `people/${ana}/touches`,
      `touches?person=${hidden}`,
      `reminders?person=${hidden}`,
      'reminders?include_done=true',
      'search?q=zephyrine',
      'search?q=dinner',
      'events?after=0&limit=200',
      'events?order=desc&limit=200',
    ];
    expect(paths.length).toBeGreaterThan(8);
    for (const p of [...paths, ...more]) {
      const { text } = await api('GET', p);
      expect(text, p).not.toMatch(new RegExp(`${SECRET}|${hidden}`, 'i'));
    }
    // Everyone else is still there.
    expect((await api('GET', `people/${ana}`)).text).toMatch(/Likes climbing[^]*|Hello Ana/);
    expect(JSON.parse((await api('GET', 'people')).text).total).toBe(1);
    expect(JSON.parse((await api('GET', 'tags')).text).tags[0].people).toBe(1);
  });

  it('no MCP tool shows them, whatever it’s asked', async () => {
    const asks = [
      {},
      ...[hidden, 'Zephyrine Quill', 'zephyrine@quill.test'].map((who) => ({
        person: who,
        people: [who],
        query: who,
        id: who,
        ids: [who],
        // Nothing here repeats the name back.
        kind: 'call',
        title: 'x',
        body: 'x',
        text: 'x',
        note: 'x',
      })),
      { id: ids.reminder, query: 'dinner', person: ana, people: [ana] },
    ];
    for (const name of MCP_TOOL_NAMES) {
      for (const args of asks) {
        const said = await tool(name, args);
        // "No one called “Zephyrine Quill”" only repeats the question.
        const answer = said.replace(/No one called “[^”]*”/g, '');
        expect(answer, `${name} ${JSON.stringify(args)}`).not.toMatch(
          new RegExp(`${SECRET}|${hidden}`, 'i'),
        );
      }
    }
  });

  it('search skips everything that involves them, as if it weren’t there', async () => {
    const mail = db
      .insert(emailMessages)
      .values({
        messageId: '<1@quill.test>',
        threadKey: 't1',
        fromEmail: 'ana@example.com',
        subject: `Lunch with ${SECRET}`,
        snippet: 'Budget talk',
        sentAt: new Date(),
        direction: 'in',
      })
      .returning({ id: emailMessages.id })
      .get().id;
    db.insert(emailPeople)
      .values([
        { emailId: mail, personId: ana, role: 'from' },
        { emailId: mail, personId: hidden, role: 'to' },
      ])
      .run();
    // You find each kind; a key finds none of them.
    const kinds = new Set(searchIndex(db, SECRET).map((h) => h.kind));
    expect([...kinds].sort()).toEqual([
      'email',
      'field',
      'note',
      'person',
      'point',
      'reminder',
      'touch',
    ]);
    for (const q of [SECRET, 'zephyrin', 'zephyrine engaged', 'budget', 'deck', 'engaged']) {
      expect(JSON.parse((await api('GET', `search?q=${encodeURIComponent(q)}`)).text), q).toEqual({
        results: [],
      });
    }
    // A typo is still forgiven when the only exact match is hidden.
    m.createPerson(db, { firstName: 'Zephyrina', lastName: 'Open', circleId: null });
    expect((await api('GET', 'search?q=zephyrine')).text).toContain('Zephyrina');
    expect((await api('GET', 'people?q=zephyrine')).text).toContain('Zephyrina');
  });

  it('answers just like someone who isn’t there, and changes nothing about them', async () => {
    const before = JSON.stringify(db.select().from(people).where(eq(people.id, hidden)).get());
    for (const [method, path] of [
      ['GET', 'people/ID'],
      ['PATCH', 'people/ID'],
      ['DELETE', 'people/ID'],
      ['POST', 'people/ID/notes'],
      ['POST', 'people/ID/touches'],
      ['POST', 'people/ID/reminders'],
      ['POST', 'people/ID/talking-points'],
      ['POST', 'people/ID/tags'],
    ] as const) {
      const body = { note: 'x', body: 'x', title: 'x', tag: 'x', kind: 'call', summary: 'x' };
      const real = await api(method, path.replace('ID', hidden), body);
      const none = await api(method, path.replace('ID', 'per_nobody'), body);
      expect(real, `${method} ${path}`).toEqual(none);
      expect(real.status).toBe(404);
    }
    expect((await api('POST', `reminders/${ids.reminder}/complete`)).status).toBe(404);
    expect(JSON.stringify(db.select().from(people).where(eq(people.id, hidden)).get())).toBe(
      before,
    );
  });

  it('adding someone with their email makes a new person, and doesn’t say why', async () => {
    const add = await api('POST', 'people', { name: 'Zed', email: 'zephyrine@quill.test' });
    expect(add.status).toBe(201);
    expect(JSON.parse(add.text)).toMatchObject({ created: true, name: 'Zed' });
    expect(add.text).not.toMatch(new RegExp(`${SECRET}[^@]|${hidden}`));
  });

  it('a key can’t set or clear it', async () => {
    await api('PATCH', `people/${ana}`, { private: true });
    expect(priv.isVisiblePerson(db, ana)).toBe(true);
  });

  it('webhooks never hear about them, and forget what was waiting', () => {
    processEvents(db);
    const sent = () => JSON.stringify(db.select().from(webhookDeliveries).all());
    expect(sent()).toContain('Hello Ana');
    expect(sent()).not.toMatch(new RegExp(`${SECRET}|${hidden}`));
    priv.setPersonPrivate(db, ana, true);
    expect(sent()).not.toContain('Hello Ana');
  });

  it('polling events moves past a long run of hidden ones', async () => {
    for (let i = 0; i < 30; i++) m.createNote(db, { personId: hidden, body: `n${i}` });
    m.createNote(db, { personId: ana, body: 'the visible one' });
    let after = 0;
    let seen = '';
    for (let i = 0; i < 20; i++) {
      const page = JSON.parse((await api('GET', `events?after=${after}&limit=2`)).text);
      seen += JSON.stringify(page.events);
      if (page.next === after) break;
      after = page.next;
    }
    expect(seen).toContain('the visible one');
  });

  it('the capture key can’t find them, but you still can', async () => {
    const key = capture.createCaptureKey();
    const res = await touchRoute.POST(
      new Request('http://crm.test/api/capture/touch', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ who: 'Zephyrine Quill', kind: 'call' }),
      }),
    );
    expect(res.status).toBe(404);
    expect(capture.resolvePerson('Zephyrine Quill')).toMatchObject({ id: hidden });
  });

  it('Comms gets no card and no updates, but still logs to them', () => {
    const subject = { contactId: 'c1', emails: ['zephyrine@quill.test'] } as never;
    const linked = comms.upsertCommsContact(db, subject, {}, 'http://crm.test');
    expect(linked).toMatchObject({ externalId: hidden, created: false });
    expect(comms.lookupForComms(db, subject, {}, 'http://crm.test').cards).toEqual([]);
    expect(comms.pullCommsContacts(db, '0:', {}, 'http://crm.test').contacts).toEqual([]);
  });

  it('merging keeps the more careful choice', () => {
    m.mergePeople(db, ana, hidden);
    expect(priv.isVisiblePerson(db, ana)).toBe(false);
  });
});
