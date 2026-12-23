import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  and,
  createDb,
  eq,
  isNull,
  touches,
  notifications,
  openSqlite,
  outbox,
  people,
  reminders,
  setSetting,
  touchPeople,
  upgradeOpen,
  type Database,
} from '@crm/db';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  draftText,
  parseDigestReply,
  pickDinner,
  planWeekKey,
  planWindow,
  smsHref,
  snoozeLength,
  spreadWeek,
  stripQuoted,
  textHandle,
  type NotificationSettings,
} from '@crm/core/shared';
import * as m from '../src/server/model/mutations';
import {
  claimForMac,
  outboxForMac,
  reportFromMac,
  saveTextSettings,
  sendMode,
  sendQueue,
  sendText,
  undoSend,
} from '../src/server/model/outbox';
import { approvePlan, buildPlan, checkedPlan, planNudgeDue } from '../src/server/model/plan';
import {
  actionsFor,
  performForNotification,
  performToken,
  readAction,
  signAction,
} from '../src/server/notify/act';
import {
  applyReply,
  checkReplies,
  digestDayFor,
  newDigestMessageId,
  resolvePerson,
  saveReplySettings,
  type MailReader,
} from '../src/server/notify/reply';
import { makeAlerts, makeDigest, notifyTick, type Senders } from '../src/server/notify/engine';
import { MAC_SEEN_KEY, saveNotifySettings } from '../src/server/notify/settings';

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
  process.env.APP_SECRET = 'test-secret-test-secret-test-secret';
});

// Tuesday 15 December 2026.
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00');
// These tests are about that day, whatever day it is now.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => void vi.useRealTimers());
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 864e5);

/** Someone due: a 30-day cadence, last touched `ago` days back. */
function add(
  firstName: string,
  opts: { lastName?: string; phone?: string; ago?: number; city?: string } = {},
) {
  const id = m.createPerson(db, {
    firstName,
    lastName: opts.lastName ?? null,
    phone: opts.phone ?? null,
    city: opts.city ?? null,
  });
  db.update(people)
    .set({ createdAt: daysAgo(400), cadenceDays: 30, lastTouchAt: daysAgo(opts.ago ?? 60) })
    .where(eq(people.id, id))
    .run();
  return id;
}
const touchesOf = (id: string) =>
  db
    .select()
    .from(touchPeople)
    .innerJoin(touches, eq(touches.id, touchPeople.touchId))
    .where(and(eq(touchPeople.personId, id), isNull(touches.deletedAt)))
    .all().length;

// ─── Words ───────────────────────────────────────────────────────────────────

describe('reading a digest reply', () => {
  it('reads touches, snoozes, done and notes, borrowing the verb', () => {
    const cmds = parseDigestReply(
      'Called Sarah, Tom\nsnooze Mia 2 weeks and texted Ana yesterday\ndone send the deck\nnote Leo: moving to Austin, in March',
      TODAY,
    );
    expect(cmds).toEqual([
      { kind: 'touch', touch: 'call', names: ['Sarah'], yesterday: false, text: 'Called Sarah' },
      { kind: 'touch', touch: 'call', names: ['Tom'], yesterday: false, text: 'Tom' },
      { kind: 'snooze', names: ['Mia'], until: '2026-12-29', text: 'snooze Mia 2 weeks' },
      {
        kind: 'touch',
        touch: 'text',
        names: ['Ana'],
        yesterday: true,
        text: 'texted Ana yesterday',
      },
      {
        kind: 'done',
        target: 'send the deck',
        names: ['send the deck'],
        text: 'done send the deck',
      },
      {
        kind: 'note',
        names: ['Leo'],
        body: 'moving to Austin, in March',
        text: expect.any(String),
      },
    ]);
  });

  it('keeps several names in one clause together', () => {
    expect(parseDigestReply('had coffee with Sarah and Tom', TODAY)[0]).toMatchObject({
      kind: 'touch',
      touch: 'meet',
      names: ['Sarah', 'Tom'],
    });
  });

  it('drops the quoted digest and signature', () => {
    const body =
      'called Sarah\n\nOn Tue, Dec 15, 2026 at 8:00 AM CRM <me@x.com> wrote:\n> Catch up with Tom';
    expect(stripQuoted(body)).toBe('called Sarah');
    expect(parseDigestReply('called Sarah\n-- \nWill', TODAY)).toHaveLength(1);
    expect(parseDigestReply('Thanks!\nhello there', TODAY)).toEqual([
      { kind: 'unknown', text: 'hello there' },
    ]);
  });

  it('understands snooze lengths', () => {
    expect(snoozeLength('Tom', TODAY).until).toBe('2026-12-22');
    expect(snoozeLength('Tom tomorrow', TODAY)).toEqual({ names: 'Tom', until: '2026-12-16' });
    expect(snoozeLength('Tom till Friday', TODAY)).toEqual({ names: 'Tom', until: '2026-12-18' });
    expect(snoozeLength('Tom next week', TODAY).until).toBe('2026-12-21');
    expect(snoozeLength('Tom for a month', TODAY).until).toBe('2027-01-15');
    expect(snoozeLength('Tom until Jan 5', TODAY).until).toBe('2027-01-05');
    expect(snoozeLength('Tom 3 days', TODAY).until).toBe('2026-12-18');
  });
});

describe('texts', () => {
  it('cleans numbers and builds Messages links', () => {
    expect(textHandle('+1 (555) 010-2030')).toBe('+15550102030');
    expect(textHandle('Sam@Example.com')).toBe('sam@example.com');
    expect(textHandle('call me')).toBeNull();
    expect(smsHref('+15550102030', 'Hi & bye?')).toBe('sms:+15550102030?&body=Hi%20%26%20bye%3F');
  });

  it('drafts a friendly text, a birthday one on birthdays', () => {
    expect(draftText({ firstName: 'Sarah', seed: 'a' })).toContain('Sarah');
    expect(draftText({ firstName: 'Sarah', seed: 'a', birthday: true })).toMatch(/birthday/i);
  });
});

describe('spreading the week', () => {
  it('plans Monday to Sunday on a Sunday, otherwise to this Sunday', () => {
    expect(planWindow('2026-12-13')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(planWindow(TODAY)[0]).toBe(TODAY);
    expect(planWindow(TODAY).at(-1)).toBe('2026-12-20');
    // Saturday: too little left, so through next Sunday.
    expect(planWindow('2026-12-19')).toHaveLength(9);
    expect(planWeekKey('2026-12-13')).toBe('2026-12-14');
    expect(planWeekKey(TODAY)).toBe('2026-12-14');
  });

  it('caps each day, keeps fixed days and returns overflow', () => {
    const days = ['d1', 'd2'];
    const c = (id: string, urgency: number, fixedDay?: string) => ({
      personId: id,
      name: id,
      firstName: id,
      urgency,
      fixedDay,
      reason: '',
    });
    const { items, overflow } = spreadWeek(
      [c('a', 1), c('b', 2), c('c', 3), c('bday', 0, 'd2'), c('d', 4)],
      days,
      2,
    );
    expect(items.map((i) => `${i.personId}@${i.day}`)).toEqual(['a@d1', 'b@d1', 'bday@d2', 'c@d2']);
    expect(overflow.map((o) => o.personId)).toEqual(['d']);
  });

  it('picks a dinner of three or four from one group', () => {
    const days = planWindow('2026-12-13');
    const c = (id: string, key: string | null) => ({
      personId: id,
      name: id,
      firstName: id,
      urgency: 0,
      reason: '',
      group: key ? { key, label: key } : null,
    });
    expect(pickDinner([c('a', 'x'), c('b', 'x'), c('c', null)], days)).toBeNull();
    const d = pickDinner([c('a', 'x'), c('b', 'x'), c('c', 'x'), c('d', 'y')], days)!;
    expect(d.people.map((p) => p.personId)).toEqual(['a', 'b', 'c']);
    expect(d.day).toBe('2026-12-17'); // Thursday
  });
});

// ─── Sending ─────────────────────────────────────────────────────────────────

describe('sending texts', () => {
  it('logs a text at once when sent from this device, and Undo takes it back', () => {
    const id = add('Sarah', { phone: '+1 555 010 2030' });
    const r = sendText(db, { personId: id, body: 'Hey!', via: 'device' }, NOW);
    expect(r.to).toBe('+15550102030');
    expect(touchesOf(id)).toBe(1);
    expect(db.select().from(outbox).where(eq(outbox.id, r.id)).get()!.status).toBe('sent');
    undoSend(db, r.id);
    expect(touchesOf(id)).toBe(0);
    expect(db.select().from(outbox).where(eq(outbox.id, r.id)).get()!.status).toBe('cancelled');
  });

  it('refuses without a number or text', () => {
    const id = add('Tom');
    expect(() => sendText(db, { personId: id, body: 'Hi', via: 'device' })).toThrow(/phone number/);
    const id2 = add('Ana', { phone: '5550102030' });
    expect(() => sendText(db, { personId: id2, body: '  ', via: 'device' })).toThrow(/Write/);
  });

  it('only queues for the Mac when sending from the Mac is on', () => {
    const id = add('Sarah', { phone: '5550102030' });
    expect(() => sendText(db, { personId: id, body: 'Hi', via: 'mac' })).toThrow(/off/);
    expect(sendMode(db, NOW)).toBe('device');
    saveTextSettings(db, { sendFromMac: true, undoSeconds: 10 });
    setSetting(db, MAC_SEEN_KEY, NOW.toISOString());
    expect(sendMode(db, NOW)).toBe('mac');
    expect(sendMode(db, new Date(NOW.getTime() + 5 * 60_000))).toBe('device');
  });

  it('holds a queued text for the Undo window, then the Mac claims, sends and reports', () => {
    saveTextSettings(db, { sendFromMac: true, undoSeconds: 10 });
    const id = add('Sarah', { phone: '5550102030' });
    const r = sendText(db, { personId: id, body: 'Hi Sarah', via: 'mac' }, NOW);
    expect(touchesOf(id)).toBe(0);
    expect(outboxForMac(db, new Date(NOW.getTime() + 5000))).toEqual([]);
    const later = new Date(NOW.getTime() + 11_000);
    expect(outboxForMac(db, later)).toEqual([
      { id: r.id, to: '5550102030', body: 'Hi Sarah', name: 'Sarah' },
    ]);
    expect(claimForMac(db, r.id, later)).toBe(true);
    expect(claimForMac(db, r.id, later)).toBe(false); // never twice
    expect(() => undoSend(db, r.id)).toThrow(/already sent/);
    reportFromMac(db, r.id, { ok: true }, later);
    expect(touchesOf(id)).toBe(1);
    expect(db.select().from(outbox).where(eq(outbox.id, r.id)).get()!.status).toBe('sent');
  });

  it('never sends a text undone in time, and marks failures without retrying', () => {
    saveTextSettings(db, { sendFromMac: true, undoSeconds: 10 });
    const id = add('Tom', { phone: '5550102030' });
    const a = sendText(db, { personId: id, body: 'One', via: 'mac' }, NOW);
    undoSend(db, a.id);
    const later = new Date(NOW.getTime() + 60_000);
    expect(claimForMac(db, a.id, later)).toBe(false);
    const b = sendText(db, { personId: id, body: 'Two', via: 'mac' }, NOW);
    expect(claimForMac(db, b.id, later)).toBe(true);
    reportFromMac(db, b.id, { ok: false, error: 'Not registered with iMessage' }, later);
    const row = db.select().from(outbox).where(eq(outbox.id, b.id)).get()!;
    expect(row.status).toBe('failed');
    expect(row.error).toMatch(/iMessage/);
    expect(outboxForMac(db, new Date(later.getTime() + 60_000))).toEqual([]);
    expect(touchesOf(id)).toBe(0);
  });

  it('marks a claimed text with no report as failed after five minutes', () => {
    saveTextSettings(db, { sendFromMac: true, undoSeconds: 5 });
    const id = add('Tom', { phone: '5550102030' });
    const r = sendText(db, { personId: id, body: 'Hi', via: 'mac' }, NOW);
    claimForMac(db, r.id, new Date(NOW.getTime() + 6000));
    outboxForMac(db, new Date(NOW.getTime() + 6 * 60_000));
    expect(db.select().from(outbox).where(eq(outbox.id, r.id)).get()!.status).toBe('failed');
  });

  it('stacks birthdays, plan texts and due people, one card each', () => {
    const sarah = add('Sarah', { phone: '5550102030', ago: 90 });
    add('Fresh', { ago: 2 });
    const cards = sendQueue(db, NOW, TODAY);
    expect(cards.map((c) => c.name)).toEqual(['Sarah']);
    expect(cards[0]!.to).toBe('5550102030');
    expect(cards[0]!.reason).toMatch(/overdue/);
    expect(sendQueue(db, NOW, TODAY, { personId: sarah })).toHaveLength(1);
  });
});

// ─── The week plan ───────────────────────────────────────────────────────────

describe('the week plan', () => {
  it('spreads due people, drafts texts, and approving saves drafts and quiets people', () => {
    const ids = ['Ana', 'Ben', 'Cy', 'Dee', 'Eve'].map((n, i) =>
      add(n, { phone: `555010203${i}`, ago: 60 + i, city: 'Austin' }),
    );
    const plan = buildPlan(db, NOW, TODAY);
    expect(plan.days[0]).toBe(TODAY);
    expect(plan.items).toHaveLength(5);
    expect(new Set(plan.items.map((i) => i.day)).size).toBeGreaterThan(1);
    expect(plan.dinner?.label).toBe('Austin');
    expect(plan.items.every((i) => i.body.length > 0)).toBe(true);

    const res = approvePlan(db, checkedPlan(db, plan, TODAY), TODAY, NOW);
    expect(res.drafts).toBe(5);
    expect(res.dinner).toBe(true);
    const drafts = db.select().from(outbox).where(eq(outbox.status, 'draft')).all();
    expect(drafts).toHaveLength(5);
    expect(db.select().from(reminders).all()[0]!.title).toMatch(/^Invite to dinner/);

    // Someone planned for later in the week is quiet until then.
    const later = plan.items.find((i) => i.day > TODAY)!;
    const p = db.select().from(people).where(eq(people.id, later.personId)).get()!;
    expect(p.snoozedUntil).not.toBeNull();

    // Approving again replaces the drafts rather than adding more.
    approvePlan(db, checkedPlan(db, plan, TODAY), TODAY, NOW);
    expect(db.select().from(outbox).where(eq(outbox.status, 'draft')).all()).toHaveLength(5);

    // Today's plan text is on today's send stack with its draft.
    const todays = plan.items.filter((i) => i.day === TODAY).map((i) => i.personId);
    const cards = sendQueue(db, NOW, TODAY);
    for (const pid of todays) {
      const card = cards.find((c) => c.personId === pid)!;
      expect(card.draftId).not.toBeNull();
    }
    expect(ids).toHaveLength(5);
  });

  it('drops unknown people and days sent back from the browser', () => {
    const id = add('Ana', { phone: '5550102030' });
    const plan = buildPlan(db, NOW, TODAY);
    const bad = {
      ...plan,
      items: [
        ...plan.items,
        { ...plan.items[0]!, personId: 'per_nope' },
        { ...plan.items[0]!, personId: id, day: '1999-01-01' },
      ],
    };
    expect(checkedPlan(db, bad, TODAY).items.map((i) => i.personId)).toEqual([id]);
  });

  it('nudges on the plan day after its time, until approved', () => {
    add('Ana');
    expect(planNudgeDue(db, { day: '2026-12-13', minutes: 16 * 60 })).toBe(false);
    expect(planNudgeDue(db, { day: '2026-12-13', minutes: 17 * 60 })).toBe(true);
    expect(planNudgeDue(db, { day: TODAY, minutes: 17 * 60 })).toBe(false);
  });
});

// ─── Notification buttons ────────────────────────────────────────────────────

describe('notification buttons', () => {
  it('signs one action, rejects tampering and expiry, and works once', () => {
    const id = add('Sarah');
    const t = signAction('done', { personId: id }, NOW);
    expect(readAction(t, NOW)?.a).toBe('done');
    const [data, mac] = t.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(data!, 'base64url').toString()), a: 'snooze' }),
    ).toString('base64url');
    expect(readAction(`${forged}.${mac}`, NOW)).toBeNull();
    expect(readAction(t, new Date(NOW.getTime() + 8 * 864e5))).toBeNull();

    expect(performToken(db, t).ok).toBe(true);
    expect(touchesOf(id)).toBe(1);
    expect(performToken(db, t).message).toBe('Already done.');
    expect(touchesOf(id)).toBe(1);
  });

  it('ticks off and snoozes reminders, snoozes people, and Text only opens the send screen', () => {
    const id = add('Sarah');
    const rem = m.addReminder(db, { personId: id, title: 'Send the deck', dueOn: TODAY });
    expect(performToken(db, signAction('snooze', { reminderId: rem })).message).toMatch(/tomorrow/);
    expect(
      db.select().from(reminders).where(eq(reminders.id, rem)).get()!.snoozedUntil,
    ).not.toBeNull();
    performToken(db, signAction('done', { reminderId: rem }));
    expect(db.select().from(reminders).where(eq(reminders.id, rem)).get()!.doneAt).not.toBeNull();
    performToken(db, signAction('snooze', { personId: id }));
    expect(db.select().from(people).where(eq(people.id, id)).get()!.snoozedUntil).not.toBeNull();
    const text = performToken(db, signAction('text', { personId: id }));
    expect(text.url).toBe(`/send?person=${id}`);
    expect(db.select().from(outbox).all()).toEqual([]);
  });

  it('puts buttons on reminders and dates, and the Mac presses them by notification id', () => {
    const settings: NotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS, timeZone: 'UTC' };
    const id = add('Sarah');
    const rem = m.addReminder(db, { personId: id, title: 'Call about the move', dueOn: TODAY });
    makeAlerts(db, settings, TODAY, NOW);
    const n = db
      .select()
      .from(notifications)
      .all()
      .find((x) => x.kind === 'reminder')!;
    expect(n.reminderId).toBe(rem);
    expect(n.personId).toBe(id);
    expect(actionsFor(n).map((a) => a.action)).toEqual(['done', 'snooze', 'text']);
    expect(actionsFor({ kind: 'digest', personId: null, reminderId: null })).toEqual([]);
    expect(performForNotification(db, n.id, 'done').ok).toBe(true);
    expect(db.select().from(reminders).where(eq(reminders.id, rem)).get()!.doneAt).not.toBeNull();
  });

  it('adds Done, Snooze and Text links under each digest line', async () => {
    const settings: NotificationSettings = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      timeZone: 'UTC',
      channels: { push: false, mac: false, email: true },
      email: {
        ...DEFAULT_NOTIFICATION_SETTINGS.email,
        to: 'me@x.com',
        host: 'smtp.x.com',
        user: 'me@x.com',
      },
    };
    saveNotifySettings(db, settings);
    process.env.APP_URL = 'https://crm.example.ts.net';
    add('Sarah');
    saveReplySettings(db, {
      enabled: true,
      imapHost: 'imap.x.com',
      imapPort: 993,
      imapSecure: true,
    });
    makeDigest(db, settings, TODAY, NOW);
    const sent: { html: string; messageId?: string }[] = [];
    const senders: Senders = {
      push: async () => {},
      email: async (_s, msg) => void sent.push(msg),
    };
    await notifyTick(db, senders, NOW);
    delete process.env.APP_URL;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.html).toContain('https://crm.example.ts.net/act/');
    expect(sent[0]!.html).toContain('/send?person=');
    expect(sent[0]!.html).toContain('Reply to this email');
    expect(sent[0]!.messageId).toMatch(/^<crm-digest\.2026-12-15\.[0-9a-f]{24}@/);
  });
});

// ─── Digest replies ──────────────────────────────────────────────────────────

describe('digest replies', () => {
  it('matches names, preferring people who are due, and asks when unsure', () => {
    const all = [
      { id: '1', firstName: 'Sarah', lastName: 'Chen', nickname: null },
      { id: '2', firstName: 'Sarah', lastName: 'Lee', nickname: null },
      { id: '3', firstName: 'Thomas', lastName: 'Li', nickname: 'Tom' },
    ];
    expect(resolvePerson(all, 'Sarah Lee', new Set())).toEqual({ person: all[1] });
    expect(resolvePerson(all, 'sarah c', new Set())).toEqual({ person: all[0] });
    expect(resolvePerson(all, 'Tom', new Set())).toEqual({ person: all[2] });
    expect(resolvePerson(all, 'Sarah', new Set(['2']))).toEqual({ person: all[1] });
    expect(resolvePerson(all, 'Sarah', new Set())).toEqual({
      error: 'Which Sarah? Sarah Chen or Sarah Lee. Reply with the full name.',
    });
    expect('error' in resolvePerson(all, 'Zed', new Set())).toBe(true);
  });

  it('does what the reply says, and a dry run changes nothing', () => {
    const sarah = add('Sarah', { lastName: 'Chen' });
    const tom = add('Tom');
    m.addReminder(db, { title: 'Send Ana the deck', dueOn: TODAY });
    const text =
      'called Sarah, snooze Tom till Friday\ndone send ana the deck\nnote Sarah: new job at Figma\nhmm';
    const dry = applyReply(db, text, TODAY, NOW, { dryRun: true });
    expect(dry.map((o) => o.ok)).toEqual([true, true, true, true, false]);
    expect(touchesOf(sarah)).toBe(0);

    const out = applyReply(db, text, TODAY, NOW);
    expect(out[0]!.message).toBe('Logged a call with Sarah Chen.');
    expect(out[1]!.message).toMatch(/Snoozed Tom until/);
    expect(out[2]!.message).toBe('Ticked off “Send Ana the deck”.');
    expect(touchesOf(sarah)).toBe(1);
    expect(db.select().from(people).where(eq(people.id, tom)).get()!.snoozedUntil).not.toBeNull();
  });

  it('acts only on replies to a digest we sent, from the digest address, and answers', async () => {
    const settings: NotificationSettings = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      timeZone: 'UTC',
      channels: { push: false, mac: false, email: true },
      email: {
        ...DEFAULT_NOTIFICATION_SETTINGS.email,
        to: 'me@x.com',
        host: 'smtp.x.com',
        user: 'me@x.com',
      },
    };
    const sarah = add('Sarah');
    saveReplySettings(db, {
      enabled: true,
      imapHost: 'imap.x.com',
      imapPort: 993,
      imapSecure: true,
    });
    const mid = newDigestMessageId(db, TODAY);
    expect(digestDayFor(db, `x ${mid}`)).toBe(TODAY);
    expect(
      digestDayFor(db, '<crm-digest.2026-12-15.000000000000000000000000@personal-crm.local>'),
    ).toBeNull();

    const mails = [
      {
        from: 'someone@else.com',
        subject: 'Re: 1 person',
        refs: mid,
        messageId: '<a>',
        text: 'called Sarah',
      },
      {
        from: 'me@x.com',
        subject: 'Re: 1 person',
        refs: '<other@x>',
        messageId: '<b>',
        text: 'called Sarah',
      },
      {
        from: 'Me <ME@x.com>',
        subject: 'Re: 1 person',
        refs: mid,
        messageId: '<c>',
        text: 'called Sarah',
      },
    ];
    const marked: string[] = [];
    const reader: MailReader = async (_cfg, want, handle) => {
      for (const mail of mails) {
        if (!want({ from: mail.from, refs: mail.refs })) continue;
        if (await handle(mail)) marked.push(mail.messageId);
      }
    };
    const answers: { subject: string; inReplyTo?: string; text: string }[] = [];
    const res = await checkReplies(
      db,
      settings,
      { read: reader, send: async (_s, msg) => void answers.push(msg), pass: 'pw' },
      NOW,
    );
    expect(res.handled).toBe(1);
    expect(marked).toEqual(['<c>']);
    expect(touchesOf(sarah)).toBe(1);
    expect(answers[0]!.subject).toBe('Re: 1 person');
    expect(answers[0]!.inReplyTo).toBe('<c>');
    expect(answers[0]!.text).toContain('Logged a call with Sarah.');

    // Throttled: a second look within two minutes does nothing.
    expect(
      (await checkReplies(db, settings, { read: reader, send: async () => {}, pass: 'pw' }, NOW))
        .handled,
    ).toBe(0);
  });
});
