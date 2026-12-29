import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  eq,
  openSqlite,
  outbox,
  people,
  reminders,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { addDays, todayIn } from '@crm/core/shared';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
let db: Database;
vi.mock('../src/server/db', () => ({ db: () => db }));

const m = await import('../src/server/model/mutations');
const { handleMcpBody, MCP_TOOL_NAMES } = await import('../src/server/platform/mcp');
const { PROMPTS, promptText } = await import('../src/lib/claude-prompts');
const { filterPeople } = await import('../src/server/model/people-filter');
const { setPersonPrivate } = await import('../src/server/platform/private');
const { moveToTrash } = await import('../src/server/model/trash');

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/db/migrations',
);

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

type Scope = 'read' | 'write';

async function rpc(method: string, params: Record<string, unknown> = {}, scope: Scope = 'write') {
  const res = handleMcpBody(db, scope, { jsonrpc: '2.0', id: 1, method, params });
  return (await res.json()) as any;
}

/** Call a tool and get its answer; throws the tool's own message when it refuses. */
async function tool(name: string, args: Record<string, unknown> = {}, scope: Scope = 'write') {
  const { result, error } = await rpc('tools/call', { name, arguments: args }, scope);
  if (error) throw new Error(error.message);
  if (result.isError) throw new Error(result.content[0].text);
  return result.structuredContent;
}

const person = (firstName: string, extra: Record<string, unknown> = {}) =>
  m.createPerson(db, { firstName, ...extra } as Parameters<typeof m.createPerson>[1]);
const DAY = 864e5;

describe('planning the week over MCP', () => {
  it('rewrites and approves the plan as drafts, and sends nothing', async () => {
    const ana = person('Ana', { circleId: 'cir_inner', phone: '+14155550101' });
    m.logTouch(db, {
      personIds: [ana],
      kind: 'call',
      occurredAt: new Date(Date.now() - 400 * DAY),
    });
    const plan = await tool('get_week_plan');
    expect(plan.people.map((p: any) => p.personId)).toEqual([ana]);

    const day = plan.days.at(-1).day;
    const next = await tool('update_week_plan', {
      people: [{ person: 'Ana', text: 'How was Lisbon?', day }],
      focus: 'Catch up with Ana.',
    });
    expect(next.people[0]).toMatchObject({ text: 'How was Lisbon?', day });
    await expect(
      tool('update_week_plan', { people: [{ person: 'Ana', day: '2020-01-01' }] }),
    ).rejects.toThrow(/day is one of/);

    expect(await tool('approve_week_plan')).toMatchObject({ textsSavedAsDrafts: 1, sent: 0 });
    const rows = db.select().from(outbox).all();
    expect(rows.map((r) => [r.status, r.body])).toEqual([['draft', 'How was Lisbon?']]);
    await expect(tool('approve_week_plan')).rejects.toThrow(/already approved/);
  });
});

describe('texts over MCP', () => {
  it('only ever saves drafts, one per person', async () => {
    const ben = person('Ben', { phone: '+14155550102' });
    const first = await tool('save_text_draft', { person: 'Ben', text: 'Hey!' });
    const second = await tool('save_text_draft', { person: 'Ben', text: 'Hey Ben!' });
    expect(second).toMatchObject({ sent: false, page: `/send?person=${ben}` });
    expect((await tool('list_text_drafts')).drafts.map((d: any) => d.text)).toEqual(['Hey Ben!']);
    const by = Object.fromEntries(
      db
        .select()
        .from(outbox)
        .all()
        .map((r) => [r.id, r.status]),
    );
    expect(by).toEqual({ [first.id]: 'cancelled', [second.id]: 'draft' });
    await tool('discard_text_draft', { id: second.id });
    expect((await tool('list_text_drafts')).drafts).toEqual([]);
  });

  it('has no tool that sends', async () => {
    const { result } = await rpc('tools/list');
    expect(result.tools.filter((t: any) => /^send|_send/.test(t.name))).toEqual([]);
  });
});

describe('open loops over MCP', () => {
  it('records a promise once, then turns it into a reminder that can be undone', async () => {
    const cy = person('Cy');
    m.createNote(db, { personId: cy, body: 'She asked for my recruiter’s email' });
    const { entries } = await tool('recent_notes');
    expect(entries[0]).toMatchObject({ kind: 'note', people: [{ id: cy, name: 'Cy' }] });
    const add = {
      source_id: entries[0].id,
      title: 'Send Cy the recruiter’s email.',
      quote: 'asked for my recruiter’s email',
    };
    expect(await tool('add_open_loop', add)).toMatchObject({ added: true });
    expect(await tool('add_open_loop', add)).toMatchObject({ added: false });
    await expect(tool('add_open_loop', { ...add, source_id: 'note_nope' })).rejects.toThrow();

    const [loop] = (await tool('list_open_loops')).openLoops;
    const closed = await tool('close_open_loop', { id: loop.id, action: 'remind' });
    expect(closed.reminder.title).toBe('Send Cy the recruiter’s email');
    expect((await tool('list_open_loops')).openLoops).toEqual([]);
    await tool('undo', { token: closed.undo });
    expect((await tool('list_open_loops')).openLoops).toHaveLength(1);
    await expect(tool('undo', { token: closed.undo })).rejects.toThrow();
  });
});

describe('changing many people over MCP', () => {
  it('previews first, applies when told to, and undoes', async () => {
    const a = person('Ana', { circleId: 'cir_network' });
    person('Ben', { circleId: 'cir_inner' });
    const until = addDays(todayIn(), 30);
    const args = { where: { circle: 'Network' }, change: 'snooze', value: until };
    const snoozed = () => db.select().from(people).where(eq(people.id, a)).get()!.snoozedUntil;
    expect(await tool('change_many', args)).toMatchObject({ applied: false, count: 1 });
    expect(snoozed()).toBeNull();
    const done = await tool('change_many', { ...args, apply: true });
    expect(snoozed()).not.toBeNull();
    await tool('undo', { token: done.undo });
    expect(snoozed()).toBeNull();
  });
});

describe('finding people', () => {
  function seed() {
    const ids = {
      maya: person('Maya', { company: 'Acme', title: 'Co-founder & CEO', city: 'Austin' }),
      raj: person('Raj', { company: 'Beta', title: 'Founder', city: 'austin' }),
      lee: person('Lee', { company: 'Gamma', title: 'Designer', city: 'Austin' }),
      zoe: person('Zoe', { company: 'Delta', title: 'Founder', city: 'Boston' }),
    };
    const ago = (n: number) => new Date(Date.now() - n * DAY);
    m.logTouch(db, { personIds: [ids.maya], kind: 'call', occurredAt: ago(200) });
    m.logTouch(db, { personIds: [ids.raj], kind: 'call', occurredAt: ago(10) });
    m.createNote(db, { personId: ids.lee, body: 'Big into bouldering on weekends' });
    return ids;
  }
  const names = async (args: Record<string, unknown>) =>
    (await tool('search_people', args)).people.map((p: any) => p.name);

  it('combines roles, places and how long it has been', async () => {
    seed();
    expect(await names({ roles: ['founder'], places: ['Austin'], not_in_touch_days: 90 })).toEqual([
      'Maya',
    ]); // Raj was 10 days ago; Lee isn't a founder; Zoe is in Boston
    expect(await names({ mentions: ['boulder'] })).toEqual(['Lee']);
    expect(await names({ in_touch_within_days: 30 })).toEqual(['Raj']);
    expect(await names({ never_in_touch: true })).toEqual(['Lee', 'Zoe']);
  });

  it('sorts longest ago first, and does not match inside words', () => {
    const ids = seed();
    const none = {
      keywords: [],
      roles: [],
      places: [],
      companies: [],
      tags: [],
      circles: [],
      starred: null,
      notInTouchForDays: null,
      inTouchWithinDays: null,
      neverInTouch: null,
      sort: 'name' as const,
    };
    expect(filterPeople(db, { ...none, roles: ['founder'], sort: 'longest_ago' })).toEqual([
      ids.zoe,
      ids.maya,
      ids.raj,
    ]);
    person('Sunny', { city: 'Sunnyvale' });
    expect(filterPeople(db, { ...none, places: ['ny'] })).toEqual([]);
  });

  it('searches notes by several words', async () => {
    seed();
    const r = await tool('search_notes', { words: ['climbing', 'bouldering'] });
    expect(r.results.map((x: any) => x.people[0].name)).toEqual(['Lee']);
  });
});

describe('what every tool must do', () => {
  it('never shows someone private, or plans anything for them unseen', async () => {
    const id = person('Zebulon', { circleId: 'cir_inner', phone: '+14155550109' });
    const ana = person('Ana', { circleId: 'cir_inner', phone: '+14155550110' });
    m.createNote(db, { personId: id, body: 'I will send Zebulon the deck on Friday' });
    for (const p of [id, ana]) {
      m.logTouch(db, {
        personIds: [p],
        kind: 'call',
        occurredAt: new Date(Date.now() - 400 * DAY),
      });
    }
    m.createNote(db, { personId: ana, body: `I will bring wine for @[Zebulon](${id})` });
    await tool('scan_open_loops');
    await tool('save_text_draft', { person: id, text: 'Hi Zebulon' });
    // The plan was made before they became private.
    expect(JSON.stringify(await tool('update_week_plan', {}))).toContain('Zebulon');
    const about = async () =>
      (await tool('search_people', { mentions: ['wine'] })).people.map((p: any) => p.id);
    expect(await about()).toContain(ana);
    setPersonPrivate(db, id, true);
    // Matching Ana here would give away the note about Zebulon.
    expect(await about()).toEqual([]);
    for (const name of MCP_TOOL_NAMES.filter((n) => !/week_plan/.test(n))) {
      const said = await tool(name, {
        words: ['deck', 'wine'],
        change: 'star',
        where: { circle: 'Inner circle' },
      }).catch(String);
      expect(JSON.stringify(said), name).not.toMatch(new RegExp(`Zebulon|${id}`));
    }
    expect(JSON.stringify(await tool('get_week_plan'))).not.toMatch(new RegExp(`Zebulon|${id}`));
    await tool('approve_week_plan');
    const drafts = db.select().from(outbox).where(eq(outbox.status, 'draft')).all();
    expect(drafts.filter((d) => d.personId === id && d.source !== 'claude')).toEqual([]);
    expect(drafts.some((d) => d.personId === ana)).toBe(true);
    expect(db.select().from(people).where(eq(people.id, id)).get()!.snoozedUntil).toBeNull();
  });

  it('never shows someone in the trash, whichever tool is asked', async () => {
    const id = person('Zebulon', { circleId: 'cir_inner', phone: '+14155550109' });
    person('Ana', { circleId: 'cir_inner' });
    m.createNote(db, { personId: id, body: 'I will send Zebulon the deck on Friday' });
    m.addReminder(db, { personId: id, title: 'Call Zebulon', dueOn: todayIn() });
    await tool('scan_open_loops');
    await tool('save_text_draft', { person: id, text: 'Hi Zebulon' });
    moveToTrash(db, 'person', id);
    const { result } = await rpc('tools/list', {}, 'read');
    for (const t of result.tools) {
      const args = t.name === 'search_notes' ? { words: ['deck', 'zebulon'] } : {};
      const res = await rpc('tools/call', { name: t.name, arguments: args }, 'read');
      expect(JSON.stringify(res), t.name).not.toContain('Zebulon');
    }
  });

  it('refuses every change to a read-only key', async () => {
    const all = (await rpc('tools/list')).result.tools;
    const readable = new Set(
      (await rpc('tools/list', {}, 'read')).result.tools.map((t: any) => t.name),
    );
    for (const t of all) {
      expect(t.annotations.readOnlyHint).toBe(readable.has(t.name));
      if (readable.has(t.name)) continue;
      const res = await rpc('tools/call', { name: t.name, arguments: {} }, 'read');
      expect(res.result.content[0].text, t.name).toMatch(/can only read/);
    }
  });

  it('marks merging as something that can’t be taken back', async () => {
    const { result } = await rpc('tools/list');
    expect(
      result.tools.filter((t: any) => t.annotations.destructiveHint).map((t: any) => t.name),
    ).toEqual(['merge_people']);
  });
});

describe('ready-made prompts', () => {
  it('lists them by scope and fills them in', async () => {
    const all = (await rpc('prompts/list')).result.prompts.map((p: any) => p.name);
    expect(all).toEqual(PROMPTS.map((p) => p.name));
    const ro = (await rpc('prompts/list', {}, 'read')).result.prompts.map((p: any) => p.name);
    expect(ro).toEqual(['catch_me_up', 'today', 'ask']);
    const got = await rpc('prompts/get', {
      name: 'catch_me_up',
      arguments: { person: 'Sarah Chen' },
    });
    expect(got.result.messages[0].content.text).toContain('Sarah Chen');
    expect((await rpc('prompts/get', { name: 'catch_me_up' })).error.code).toBe(-32602);
    expect((await rpc('prompts/get', { name: 'plan_my_week' }, 'read')).error).toBeDefined();
  });

  it('only mentions tools that exist', async () => {
    const names = new Set((await rpc('tools/list')).result.tools.map((t: any) => t.name));
    for (const p of PROMPTS) {
      const text = promptText(p.name, Object.fromEntries(p.args.map((a) => [a.name, 'x'])));
      for (const [word] of text.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)) {
        if (word === 'not_in_touch_days') continue;
        expect(names, `${p.name} says ${word}`).toContain(word);
      }
    }
  });

  it('offers names while filling in who', async () => {
    person('Sarah', { lastName: 'Chen' });
    const r = await rpc('completion/complete', {
      ref: { type: 'ref/prompt', name: 'catch_me_up' },
      argument: { name: 'person', value: 'sar' },
    });
    expect(r.result.completion.values).toEqual(['Sarah Chen']);
  });
});

it('snoozes a reminder', async () => {
  const id = m.addReminder(db, { personId: person('Dee'), title: 'Call', dueOn: todayIn() });
  const until = addDays(todayIn(), 7);
  await tool('snooze_reminder', { id, until });
  const row = db.select().from(reminders).where(eq(reminders.id, id)).get()!;
  expect(row.snoozedUntil).toBe(until);
});
