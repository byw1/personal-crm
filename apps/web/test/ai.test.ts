import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createDb, eq, openSqlite, people, upgradeOpen, type Database } from '@crm/db';
import { mentionToken, parseCapture } from '@crm/core/shared';
import * as m from '../src/server/model/mutations';
import { commitCapture, resolveCapture } from '../src/server/model/capture';
import type { Complete, CompleteRequest } from '../src/server/ai/client';
import {
  aiParseCapture,
  askToFilter,
  catchMeUp,
  draftCheckIn,
  isEmptyFilter,
  suggestTalkingPoints,
  type AskFilter,
} from '../src/server/ai/features';
import { runAsk } from '../src/server/ai/ask';
import { personDossier } from '../src/server/ai/context';
import {
  aiReady,
  decryptKey,
  encryptKey,
  getAiSettings,
  readApiKey,
  saveAiSettings,
} from '../src/server/ai/settings';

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

const TODAY = '2026-12-15'; // a Tuesday
const NOW = new Date('2026-12-15T12:00:00').getTime();
const SECRET = 'test-secret-0123456789abcdef';

/** A stand-in for Claude: records each request and answers with a canned reply. */
function fake(answer: unknown) {
  const calls: CompleteRequest[] = [];
  const complete: Complete = async (req) => {
    calls.push(req);
    return typeof answer === 'string' ? answer : JSON.stringify(answer);
  };
  return { complete, calls };
}

describe('AI settings', () => {
  it('is off by default and needs both the switch and a key', () => {
    expect(getAiSettings(db)).toMatchObject({ enabled: false, hasKey: false });
    expect(aiReady(db, 'brief')).toBe(false);

    saveAiSettings(db, { enabled: true }, SECRET);
    expect(aiReady(db, 'brief')).toBe(false); // no key yet

    const s = saveAiSettings(db, { apiKey: 'sk-ant-api03-abcdefghijWXYZ' }, SECRET);
    expect(s).toMatchObject({ enabled: true, hasKey: true, keyHint: 'WXYZ' });
    expect(aiReady(db, 'brief')).toBe(true);

    saveAiSettings(db, { features: { brief: false } }, SECRET);
    expect(aiReady(db, 'brief')).toBe(false);
    expect(aiReady(db, 'draft')).toBe(true);
  });

  it('stores the key encrypted and only reads it back with the right secret', () => {
    saveAiSettings(db, { apiKey: 'sk-ant-api03-secretsecret1234' }, SECRET);
    const raw = db.$client.prepare(`select value from app_settings where key = 'ai'`).get() as {
      value: string;
    };
    expect(raw.value).not.toContain('secretsecret');
    expect(readApiKey(db, SECRET)).toBe('sk-ant-api03-secretsecret1234');
    expect(readApiKey(db, 'some-other-secret-value!!')).toBeNull();
    expect(decryptKey(encryptKey('x', SECRET), SECRET)).toBe('x');

    saveAiSettings(db, { removeKey: true }, SECRET);
    expect(readApiKey(db, SECRET)).toBeNull();
    expect(getAiSettings(db).keyHint).toBeNull();
  });

  it('keeps the saved key when the form leaves the key box empty', () => {
    saveAiSettings(db, { apiKey: 'sk-ant-api03-keepmekeepme99' }, SECRET);
    saveAiSettings(db, { apiKey: '', model: 'claude-haiku-5-5' }, SECRET);
    expect(readApiKey(db, SECRET)).toBe('sk-ant-api03-keepmekeepme99');
    expect(getAiSettings(db).model).toBe('claude-haiku-5-5');
    saveAiSettings(db, { model: 'gpt-9' }, SECRET);
    expect(getAiSettings(db).model).toBe('claude-haiku-5-5');
  });
});

describe('AI quick capture', () => {
  it('uses Claude’s reading and keeps @mentions from the rules', async () => {
    const ana = m.createPerson(db, { firstName: 'Ana', lastName: 'Ruiz' });
    const line = `Grabbed ramen with Priya Raman and ${mentionToken('Ana Ruiz', ana)}, she's joining Figma. Send her the deck next Friday`;
    const rules = parseCapture(line, TODAY);
    const { complete, calls } = fake({
      kind: 'meet',
      people: [
        { firstName: 'Priya', lastName: 'Raman' },
        { firstName: 'Ana', lastName: 'Ruiz' },
      ],
      company: 'Figma',
      followUp: { dueOn: '2026-12-25', title: 'Send Priya the deck' },
    });
    const parsed = await aiParseCapture(complete, line, TODAY, rules);
    expect(calls[0]!.prompt).toContain('Today is Tuesday, 2026-12-15');
    expect(calls[0]!.prompt).toContain('Already linked (leave out of people): Ana Ruiz');
    expect(calls[0]!.prompt).not.toContain(ana);
    expect(calls[0]!.schema).toBeTruthy();
    expect(parsed.kind).toBe('meet');
    expect(parsed.names.map((n) => n.text)).toEqual(['Priya Raman']);
    expect(parsed.mentionIds).toEqual([ana]);
    expect(parsed.company).toBe('Figma');
    expect(parsed.followUp).toEqual({ dueOn: '2026-12-25', title: 'Send Priya the deck' });

    const preview = resolveCapture(db, parsed);
    const res = commitCapture(db, {
      ...parsed,
      people: [
        ...preview.names.map((n) => ({ firstName: n.firstName, lastName: n.lastName })),
        { id: ana },
      ],
    });
    expect(res.touchId).toBeTruthy();
    expect(res.created).toHaveLength(1);
    expect(res.reminderId).toBeTruthy();
  });

  it('drops a follow-up in the past or garbled dates', async () => {
    const rules = parseCapture('Called Tom', TODAY);
    for (const dueOn of ['2026-12-01', 'next week', '2031-01-01']) {
      const { complete } = fake({
        kind: 'call',
        people: [{ firstName: 'Tom', lastName: null }],
        company: null,
        followUp: { dueOn, title: null },
      });
      const parsed = await aiParseCapture(complete, 'Called Tom', TODAY, rules);
      expect(parsed.followUp).toBeNull();
      expect(parsed.names[0]).toMatchObject({ firstName: 'Tom', lastName: null, text: 'Tom' });
    }
  });

  it('fails on an answer that isn’t the right shape, so the rules take over', async () => {
    const rules = parseCapture('Coffee with Sarah', TODAY);
    await expect(aiParseCapture(fake('not json').complete, 'x', TODAY, rules)).rejects.toThrow();
    await expect(
      aiParseCapture(fake({ kind: 'carrier pigeon' }).complete, 'x', TODAY, rules),
    ).rejects.toThrow();
  });
});

describe('person features', () => {
  function seed() {
    const id = m.createPerson(db, {
      firstName: 'Priya',
      lastName: 'Raman',
      company: 'Stripe',
      title: 'Engineering manager',
      city: 'Austin',
      phone: '+1 512 555 0100',
      email: 'priya@example.com',
    });
    m.createNote(db, {
      personId: id,
      body: 'Moving to Austin in March. Daughter Mia starts school.',
    });
    m.logTouch(db, { personIds: [id], kind: 'meet', body: 'Lunch: training for a marathon' });
    m.addTalkingPoint(db, id, 'Ask about the marathon');
    return id;
  }

  it('builds the brief from notes and never sends contact details', async () => {
    const id = seed();
    const d = personDossier(db, id)!;
    expect(d.text).toContain('Works: Engineering manager at Stripe');
    expect(d.text).toContain('Daughter Mia');
    expect(d.text).toContain('marathon');
    expect(d.text).not.toContain('555');
    expect(d.text).not.toContain('priya@example.com');
    expect(d.phone).toBe('+1 512 555 0100');

    const { complete, calls } = fake('Priya runs eng at Stripe and is moving to Austin.');
    expect(await catchMeUp(db, complete, id, TODAY)).toContain('Austin');
    expect(calls[0]!.prompt).toContain('Daughter Mia');
    expect(calls[0]!.schema).toBeUndefined();
  });

  it('suggests talking points without repeating ones already planned', async () => {
    const id = seed();
    const { complete } = fake({
      points: [
        'Ask about the marathon',
        '- Ask how the Austin move is going',
        '',
        'How is Mia finding school?',
      ],
    });
    expect(await suggestTalkingPoints(db, complete, id, TODAY)).toEqual([
      'Ask how the Austin move is going',
      'How is Mia finding school?',
    ]);
  });

  it('drafts a check-in text and passes the tone and topic along', async () => {
    const id = seed();
    const { complete, calls } = fake('"Hey Priya! How’s marathon training going?"');
    const text = await draftCheckIn(db, complete, id, TODAY, { tone: 'brief', about: 'the race' });
    expect(text).toBe('Hey Priya! How’s marathon training going?');
    expect(calls[0]!.system).toContain('one sentence');
    expect(calls[0]!.prompt).toContain('about: the race');
  });

  it('refuses for someone in the trash', async () => {
    const id = seed();
    db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, id)).run();
    await expect(catchMeUp(db, fake('x').complete, id, TODAY)).rejects.toThrow(/isn’t here/);
  });
});

describe('Ask', () => {
  const blank: AskFilter = {
    explanation: '',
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
    sort: 'name',
  };
  const day = 86_400_000;

  function seed() {
    const ids = {
      maya: m.createPerson(db, {
        firstName: 'Maya',
        company: 'Acme',
        title: 'Co-founder & CEO',
        city: 'Austin',
      }),
      raj: m.createPerson(db, {
        firstName: 'Raj',
        company: 'Beta',
        title: 'Founder',
        city: 'austin',
      }),
      lee: m.createPerson(db, {
        firstName: 'Lee',
        company: 'Gamma',
        title: 'Designer',
        city: 'Austin',
      }),
      zoe: m.createPerson(db, {
        firstName: 'Zoe',
        company: 'Delta',
        title: 'Founder',
        city: 'Boston',
      }),
    };
    m.logTouch(db, { personIds: [ids.maya], kind: 'call', occurredAt: new Date(NOW - 200 * day) });
    m.logTouch(db, { personIds: [ids.raj], kind: 'call', occurredAt: new Date(NOW - 10 * day) });
    m.createNote(db, { personId: ids.lee, body: 'Big into bouldering on weekends' });
    return ids;
  }

  it('turns a question into a filter with the CRM’s own vocabulary', async () => {
    seed();
    const { complete, calls } = fake({
      ...blank,
      explanation: 'Founders in Austin, 3+ months',
      roles: ['founder', ' founder', 'co-founder'],
      places: ['Austin'],
      notInTouchForDays: 90,
      sort: 'longest_ago',
    });
    const f = await askToFilter(
      db,
      complete,
      'founders in Austin I haven’t talked to in 3 months',
      TODAY,
    );
    expect(calls[0]!.prompt).toContain('Cities in use: Austin');
    expect(calls[0]!.prompt).toContain('Co-founder & CEO');
    expect(calls[0]!.prompt).toContain('Inner');
    expect(f.roles).toEqual(['founder', 'co-founder']);
    expect(isEmptyFilter(f)).toBe(false);
  });

  it('matches founders in Austin not talked to in 3 months', () => {
    const ids = seed();
    const found = runAsk(
      db,
      { ...blank, roles: ['founder'], places: ['Austin'], notInTouchForDays: 90 },
      NOW,
    );
    expect(found).toEqual([ids.maya]); // Raj was 10 days ago; Lee isn't a founder; Zoe is in Boston
  });

  it('matches keywords in notes, recent contact, and sorts', () => {
    const ids = seed();
    expect(runAsk(db, { ...blank, keywords: ['boulder'] }, NOW)).toEqual([ids.lee]);
    expect(runAsk(db, { ...blank, inTouchWithinDays: 30 }, NOW)).toEqual([ids.raj]);
    expect(runAsk(db, { ...blank, neverInTouch: true }, NOW)).toEqual([ids.lee, ids.zoe]);
    expect(runAsk(db, { ...blank, roles: ['founder'], sort: 'longest_ago' }, NOW)).toEqual([
      ids.zoe,
      ids.maya,
      ids.raj,
    ]);
    // "NY" must not match "Sunnyvale"-style substrings.
    m.createPerson(db, { firstName: 'Sunny', city: 'Sunnyvale' });
    expect(runAsk(db, { ...blank, places: ['ny'] }, NOW)).toEqual([]);
  });
});
