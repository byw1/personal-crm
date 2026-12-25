import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  DemoBusyError,
  DemoSandboxes,
  createDb,
  demoRoute,
  demoTemplate,
  getDb,
  openSqlite,
  people,
  runWithDb,
} from '../src/index.js';

const MIN = 60_000;
let template: Buffer;
beforeAll(async () => {
  template = await demoTemplate();
});
afterEach(() => {
  delete process.env.CRM_DEMO;
});

const add = (firstName: string) => getDb().insert(people).values({ firstName }).run();
const names = () =>
  getDb()
    .select({ n: people.firstName })
    .from(people)
    .all()
    .map((r) => r.n);

describe('demo sandboxes', () => {
  it('keeps two visitors apart while their requests overlap', async () => {
    const boxes = new DemoSandboxes(template);
    const visit = (name: string, wait: number) =>
      runWithDb(boxes.create().db, async () => {
        add(name);
        await new Promise((r) => setTimeout(r, wait));
        return names();
      });
    expect(await Promise.all([visit('Ana', 10), visit('Ben', 2)])).toEqual([['Ana'], ['Ben']]);
  });

  it('ends when idle, and after its whole life however busy', () => {
    let now = 0;
    const boxes = new DemoSandboxes(template, {
      idleMs: 10 * MIN,
      lifeMs: 25 * MIN,
      now: () => now,
    });
    const { id } = boxes.create();
    now = 9 * MIN;
    expect(boxes.use(id)?.id).toBe(id);
    now = 18 * MIN;
    expect(boxes.use(id)?.id).toBe(id);
    now = 26 * MIN;
    expect(boxes.use(id)).toBeNull();
    const idle = boxes.create();
    now += 11 * MIN;
    boxes.sweep();
    expect(boxes.size).toBe(0);
    expect(idle.db.$client.open).toBe(false);
    expect(boxes.use(undefined)).toBeNull();
  });

  it('when full, ends the quietest one but never one in use', () => {
    let now = 0;
    const boxes = new DemoSandboxes(template, { max: 2, now: () => now });
    const a = boxes.create();
    const b = boxes.create();
    expect(() => boxes.create()).toThrow(DemoBusyError);
    now = 6 * MIN;
    boxes.use(b.id);
    boxes.create();
    expect(boxes.use(a.id)).toBeNull();
    expect(boxes.use(b.id)).not.toBeNull();
  });

  it('stops one visitor filling the memory', () => {
    const boxes = new DemoSandboxes(template, { maxBytes: 1024 * 1024 });
    const box = boxes.create();
    expect(() =>
      runWithDb(box.db, () => {
        for (let i = 0; i < 50; i++) add('x'.repeat(100_000));
      }),
    ).toThrow(/full/);
  });

  it('opens no database file', () => {
    process.env.CRM_DEMO = '1';
    expect(() => openSqlite('/tmp/never.sqlite')).toThrow(/nothing on disk/);
    expect(() => createDb(openSqlite(':memory:'))).not.toThrow();
  });
});

describe('demoRoute', () => {
  it.each([
    ['/demo', 'public'],
    ['/api/health', 'public'],
    ['/_next/static/chunks/a.js', 'public'],
    ['/demo/start', 'start'],
    ['/', 'app'],
    ['/people/per_1', 'app'],
    ['/settings/loop', 'app'],
    ['/api/export', 'app'],
    ['/settings/email', 'off'],
    ['/settings/email.rsc', 'off'],
    ['/settings/backups/x', 'off'],
    ['/login', 'front'],
    ['/setup', 'front'],
    ['/sw.js', 'gone'],
    ['/api/v1/people', 'gone'],
    ['/api/healthy', 'gone'],
  ])('%s is %s', (path, kind) => expect(demoRoute(path)).toBe(kind));
});
