import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  eq,
  events,
  openSqlite,
  people,
  reminders,
  rules as rulesTable,
  upgradeOpen,
  webhookDeliveries,
  webhooks,
  type Database,
} from '@crm/db';

vi.mock('server-only', () => ({}));
let db: Database;
vi.mock('../src/server/db', () => ({ db: () => db }));

const m = await import('../src/server/model/mutations');
const keys = await import('../src/server/platform/keys');
const { handleApi } = await import('../src/server/platform/api');
const { handleMcpBody, MCP_TOOL_NAMES } = await import('../src/server/platform/mcp');
const { processEvents } = await import('../src/server/platform/runner');
const rulesMod = await import('../src/server/platform/rules');
const hooks = await import('../src/server/platform/webhooks');

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const WRITE = { id: 'k', name: 'test', scope: 'write' as const };
const READ = { id: 'k', name: 'test', scope: 'read' as const };

async function call(
  method: string,
  path: string,
  body: Record<string, unknown> = {},
  key: { id: string; name: string; scope: 'read' | 'write' } = WRITE,
) {
  const u = new URL(path, 'http://crm.test/');
  const res = handleApi(db, {
    method,
    path: u.pathname.split('/').filter(Boolean),
    query: u.searchParams,
    body,
    origin: 'http://crm.test',
    key,
  });
  return { status: res.status, data: (await res.json()) as any };
}

async function rpc(method: string, params: Record<string, unknown> = {}, scope = 'write') {
  const res = handleMcpBody(db, scope as 'read' | 'write', {
    jsonrpc: '2.0',
    id: 1,
    method,
    params,
  });
  return (await res.json()) as any;
}

describe('API keys', () => {
  it('stores only a hash, checks it and can be revoked', () => {
    const { id, key } = keys.createApiKey(db, { name: 'Zapier', scope: 'read' });
    expect(key).toMatch(/^crm_[a-z0-9]{8}_/);
    const raw = JSON.stringify(db.$client.prepare('select * from api_keys').all());
    expect(raw).not.toContain(key);
    const h = new Headers({ authorization: `Bearer ${key}` });
    expect(keys.verifyApiKey(db, h)).toMatchObject({ name: 'Zapier', scope: 'read' });
    expect(keys.verifyApiKey(db, new Headers({ 'x-api-key': key }))).not.toBeNull();
    expect(keys.verifyApiKey(db, new Headers({ authorization: `Bearer ${key}x` }))).toBeNull();
    keys.revokeApiKey(db, id);
    expect(keys.verifyApiKey(db, h)).toBeNull();
    expect(keys.listApiKeys(db)).toEqual([]);
  });

  it('needs a name', () => {
    expect(() => keys.createApiKey(db, { name: ' ' })).toThrow(m.InputError);
  });
});

describe('REST API', () => {
  it('adds, finds, changes and deletes people', async () => {
    const add = await call('POST', 'people', {
      name: 'Sam Rivera',
      email: 'sam@acme.io',
      company: 'Acme',
      title: 'CTO',
      link: 'https://www.linkedin.com/in/samrivera/',
      tags: ['investor'],
    });
    expect(add.status).toBe(201);
    expect(add.data).toMatchObject({
      name: 'Sam Rivera',
      company: 'Acme',
      title: 'CTO',
      emails: ['sam@acme.io'],
      tags: ['investor'],
      created: true,
    });
    const id = add.data.id as string;

    // Same email again fills in, doesn't copy.
    const again = await call('POST', 'people', { name: 'Sam Rivera', email: 'SAM@acme.io' });
    expect(again.status).toBe(200);
    expect(again.data.id).toBe(id);

    const look = await call('GET', 'people/lookup?link=linkedin.com/in/samrivera');
    expect(look.data.person.id).toBe(id);
    const byName = await call('GET', 'people/lookup?name=Sam%20Rivera');
    expect(byName.data.person).toBeNull();
    expect(byName.data.candidates[0].id).toBe(id);

    const list = await call('GET', 'people?tag=investor');
    expect(list.data.total).toBe(1);
    const search = await call('GET', 'people?q=acme');
    expect(search.data.people[0].id).toBe(id);

    const patched = await call('PATCH', `people/${id}`, {
      starred: true,
      addTags: ['friend'],
      removeTags: ['investor'],
      cadenceDays: 30,
    });
    expect(patched.data).toMatchObject({ starred: true, tags: ['friend'], cadenceDays: 30 });

    expect((await call('DELETE', `people/${id}`)).status).toBe(200);
    expect((await call('GET', `people/${id}`)).status).toBe(404);
  });

  it('logs touches, notes and reminders', async () => {
    const id = m.createPerson(db, { firstName: 'Ana', lastName: 'Lopez' });
    const t = await call('POST', `people/${id}/touches`, { kind: 'call', note: 'Caught up' });
    expect(t.status).toBe(201);
    expect(t.data).toMatchObject({ kind: 'call', body: 'Caught up' });
    const byName = await call('POST', 'touches', { people: ['Ana Lopez'], kind: 'text' });
    expect(byName.data.people[0].id).toBe(id);
    expect((await call('POST', 'touches', { people: ['Nobody'], kind: 'text' })).status).toBe(404);
    expect((await call('POST', `people/${id}/touches`, { kind: 'telegram' })).status).toBe(400);

    const n = await call('POST', `people/${id}/notes`, { body: 'Loves climbing' });
    expect(n.data.body).toBe('Loves climbing');

    const r = await call('POST', 'reminders', {
      person: 'Ana Lopez',
      title: 'Send deck',
      inDays: 0,
    });
    expect(r.status).toBe(201);
    const done = await call('POST', `reminders/${r.data.id}/complete`);
    expect(done.data.ok).toBe(true);

    const detail = await call('GET', `people/${id}`);
    expect(detail.data.recentTouches).toHaveLength(2);
    expect(detail.data.notes[0].body).toBe('Loves climbing');
    expect(detail.data.lastTouchAt).not.toBeNull();

    const today = await call('GET', 'today');
    expect(today.status).toBe(200);
  });

  it('read keys cannot change anything; bad routes say so', async () => {
    expect((await call('POST', 'people', { name: 'X' }, READ)).status).toBe(403);
    expect((await call('GET', 'people', {}, READ)).status).toBe(200);
    expect((await call('GET', 'nope')).status).toBe(404);
    expect((await call('PUT', 'people')).status).toBe(405);
    expect((await call('POST', 'people', {})).status).toBe(400);
    expect((await call('GET', 'me', {}, READ)).data.key.scope).toBe('read');
  });

  it('subscribes hooks and lists events', async () => {
    keys.createApiKey(db, { name: 'n8n' }); // a live key makes events record
    const hook = await call('POST', 'hooks', {
      url: 'https://hooks.example.com/a',
      events: ['person.created'],
    });
    expect(hook.status).toBe(201);
    expect(hook.data.secret).toMatch(/^whsec_/);
    expect((await call('POST', 'hooks', { url: 'ftp://x' })).status).toBe(400);
    expect((await call('POST', 'hooks', { url: 'https://x.io', events: ['bad'] })).status).toBe(
      400,
    );
    m.createPerson(db, { firstName: 'Eve' });
    const ev = await call('GET', 'events?after=0');
    expect(ev.data.events.map((e: any) => e.type)).toContain('person.created');
    expect(ev.data.events[0].person.name).toBe('Eve');
    const desc = await call('GET', 'events?order=desc&limit=1');
    expect(desc.data.events).toHaveLength(1);
    expect((await call('DELETE', `hooks/${hook.data.id}`)).status).toBe(200);
  });
});

describe('events', () => {
  it('are only recorded while something listens', () => {
    m.createPerson(db, { firstName: 'Quiet' });
    expect(db.select().from(events).all()).toHaveLength(0);
    keys.createApiKey(db, { name: 'k' });
    const id = m.createPerson(db, { firstName: 'Heard' });
    m.logTouch(db, { personIds: [id], kind: 'call' });
    m.addPersonTags(db, [id], ['x']);
    const types = db
      .select()
      .from(events)
      .all()
      .map((e) => e.type);
    expect(types).toEqual(['person.created', 'touch.logged', 'tag.added']);
  });
});

describe('MCP server', () => {
  it('initializes and lists tools by scope', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18' });
    expect(init.result.protocolVersion).toBe('2025-06-18');
    expect(init.result.capabilities.tools).toBeDefined();
    const all = await rpc('tools/list');
    expect(all.result.tools.map((t: any) => t.name)).toEqual(MCP_TOOL_NAMES);
    const ro = await rpc('tools/list', {}, 'read');
    expect(ro.result.tools.every((t: any) => t.annotations.readOnlyHint)).toBe(true);
    expect((await rpc('nope')).error.code).toBe(-32601);
    const note = handleMcpBody(db, 'write', {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(note.status).toBe(202);
  });

  it('runs tools', async () => {
    const add = await rpc('tools/call', {
      name: 'add_person',
      arguments: { name: 'Lee Park', email: 'lee@x.io', tags: ['founder'] },
    });
    expect(add.result.isError).toBeUndefined();
    expect(add.result.structuredContent.person.name).toBe('Lee Park');
    const logged = await rpc('tools/call', {
      name: 'log_touch',
      arguments: { people: ['lee@x.io'], kind: 'meet', note: 'Coffee' },
    });
    expect(logged.result.structuredContent.people[0].name).toBe('Lee Park');
    const found = await rpc('tools/call', {
      name: 'search_people',
      arguments: { tag: 'founder' },
    });
    expect(found.result.structuredContent.total).toBe(1);
    const missing = await rpc('tools/call', {
      name: 'get_person',
      arguments: { person: 'Nobody Here' },
    });
    expect(missing.result.isError).toBe(true);
    const denied = await rpc(
      'tools/call',
      { name: 'add_note', arguments: { person: 'Lee Park', body: 'x' } },
      'read',
    );
    expect(denied.result.isError).toBe(true);
  });
});

describe('rules', () => {
  it('runs on events, with conditions, and stops chains', () => {
    const vip = rulesMod.RULE_TEMPLATES.find((t) => t.id === 'vip-star')!;
    rulesMod.createRule(db, vip.rule);
    rulesMod.createRule(db, {
      trigger: 'person.created',
      conditions: [{ kind: 'companyContains', text: 'acme' }],
      actions: [
        { kind: 'addReminder', title: 'Follow up with {first}', inDays: 3 },
        { kind: 'addTag', tag: 'VIP' },
      ],
    });
    processEvents(db); // start the cursor

    const other = m.createPerson(db, { firstName: 'Bo', company: 'Globex' });
    const sam = m.createPerson(db, { firstName: 'Sam', company: 'Acme Inc' });
    processEvents(db);
    processEvents(db);

    const samRow = db.select().from(people).where(eq(people.id, sam)).get()!;
    expect(samRow.starred).toBe(true); // second rule tagged VIP, which ran the first
    expect(samRow.cadenceDays).toBe(30);
    const rem = db.select().from(reminders).where(eq(reminders.personId, sam)).all();
    expect(rem.map((r) => r.title)).toEqual(['Follow up with Sam']);
    expect(db.select().from(reminders).where(eq(reminders.personId, other)).all()).toEqual([]);
    const counts = rulesMod.listRules(db).map((r) => r.runCount);
    expect(counts).toEqual([1, 1]);
  });

  it('can’t loop forever', () => {
    rulesMod.createRule(db, {
      trigger: 'tag.added',
      conditions: [],
      actions: [{ kind: 'addReminder', title: 'again', inDays: 1 }],
    });
    rulesMod.createRule(db, {
      trigger: 'reminder.created',
      conditions: [],
      actions: [
        { kind: 'removeTag', tag: 'a' },
        { kind: 'addTag', tag: 'a' },
      ],
    });
    processEvents(db);
    const id = m.createPerson(db, { firstName: 'Loop' });
    m.addPersonTags(db, [id], ['a']);
    for (let i = 0; i < 10; i++) processEvents(db);
    const n = db.select().from(reminders).where(eq(reminders.personId, id)).all().length;
    expect(n).toBeLessThanOrEqual(2);
  });

  it('checks input', () => {
    expect(() => rulesMod.createRule(db, { trigger: 'nope', actions: [{ kind: 'star' }] })).toThrow(
      m.InputError,
    );
    expect(() => rulesMod.createRule(db, { trigger: 'person.created', actions: [] })).toThrow(
      'Add at least one thing to do.',
    );
    expect(() =>
      rulesMod.createRule(db, {
        trigger: 'person.created',
        conditions: [{ kind: 'touchKind', touchKind: 'call' }],
        actions: [{ kind: 'star' }],
      }),
    ).toThrow(m.InputError);
    const id = rulesMod.createRule(db, { trigger: 'person.created', actions: [{ kind: 'star' }] });
    expect(db.select().from(rulesTable).where(eq(rulesTable.id, id)).get()!.name).toContain(
      'star them',
    );
  });
});

describe('webhooks', () => {
  it('sends signed events, retries and gives up', async () => {
    const { id, secret } = hooks.createWebhook(db, { url: 'https://example.com/hook' });
    processEvents(db);
    m.createPerson(db, { firstName: 'Kim' });
    processEvents(db);
    const sent: { url: string; init: RequestInit }[] = [];
    let status = 500;
    const fetchFn = async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return { status };
    };
    const t0 = new Date();
    await hooks.sendDueDeliveries(db, fetchFn, t0);
    expect(sent).toHaveLength(1);
    const d1 = db.select().from(webhookDeliveries).get()!;
    expect(d1).toMatchObject({ status: 'pending', attempts: 1, responseCode: 500 });
    // Not due again until the retry delay passes.
    await hooks.sendDueDeliveries(db, fetchFn, new Date(t0.getTime() + 30_000));
    expect(sent).toHaveLength(1);
    status = 204;
    await hooks.sendDueDeliveries(db, fetchFn, new Date(t0.getTime() + 61_000));
    expect(sent).toHaveLength(2);
    expect(db.select().from(webhookDeliveries).get()!.status).toBe('ok');

    const { init } = sent[1]!;
    const headers = init.headers as Record<string, string>;
    const sig = headers['CRM-Signature']!;
    const [, t, v1] = sig.match(/^t=(\d+),v1=([0-9a-f]+)$/)!;
    const body = String(init.body);
    expect(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')).toBe(v1);
    expect(JSON.parse(body)).toMatchObject({ type: 'person.created', person: { name: 'Kim' } });
    expect(hooks.recentDeliveries(db, id)[0]!.status).toBe('ok');
  });

  it('only sends the events a hook asked for, and 410 removes API hooks', async () => {
    hooks.createWebhook(db, {
      url: 'https://example.com/a',
      eventTypes: ['touch.logged'],
      createdBy: 'api',
    });
    processEvents(db);
    const id = m.createPerson(db, { firstName: 'Jo' });
    m.logTouch(db, { personIds: [id], kind: 'call' });
    processEvents(db);
    const queued = db.select().from(webhookDeliveries).all();
    expect(queued.map((d) => d.eventType)).toEqual(['touch.logged']);
    await hooks.sendDueDeliveries(db, async () => ({ status: 410 }));
    expect(db.select().from(webhooks).all()).toHaveLength(0);
  });
});
