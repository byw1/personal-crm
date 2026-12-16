import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  companies,
  contactMethods,
  createDb,
  emailMessages,
  emailPeople,
  eq,
  openSqlite,
  people,
  positions,
  talkingPoints,
  touchPeople,
  touches,
  upgradeOpen,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import {
  emailFilter,
  ingestEmails,
  personEmail,
  setEmailHandled,
  unansweredEmails,
  type IncomingEmail,
} from '../src/server/model/email';
import {
  considerJobChange,
  pendingJobChange,
  radarFromImport,
  undoJobChange,
} from '../src/server/model/job-radar';
import {
  acceptSuggestion,
  dismissSuggestion,
  pendingCounts,
  pendingSuggestions,
  reopenSuggestion,
} from '../src/server/model/sync';
import {
  decryptPassword,
  encryptPassword,
  getEmailSettings,
  myAddresses,
  saveEmailSettings,
} from '../src/server/email/settings';
import { friendlyError } from '../src/server/email/imap';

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

const ME = 'me@example.com';
const NOW = new Date();
const daysAgo = (n: number, h = 10) => {
  const d = new Date(NOW.getTime() - n * 86_400_000);
  d.setHours(h, 0, 0, 0);
  return d;
};
const opts = { me: [ME], logTouches: true, radar: true, now: NOW };

function person(firstName: string, lastName: string, email: string, company?: string) {
  const id = m.createPerson(db, { firstName, lastName, company });
  m.addContact(db, id, { kind: 'email', value: email });
  // Jobs typed in long ago, so recent emails can overrule them.
  db.update(positions)
    .set({ createdAt: new Date('2025-01-01') })
    .run();
  return id;
}

let n = 0;
function mail(
  p: Partial<IncomingEmail> & { from: IncomingEmail['from']; date: Date },
): IncomingEmail {
  n++;
  return {
    messageId: `<m${n}@test>`,
    to: [{ email: ME }],
    subject: 'Hello',
    text: 'Hi!',
    ...p,
    date: p.date.toISOString(),
  };
}

const touchesOf = (id: string) =>
  db
    .select({ id: touches.id, kind: touches.kind, body: touches.body })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(eq(touchPeople.personId, id))
    .all();

const jobsOf = (id: string) =>
  db
    .select({ company: companies.name, title: positions.title, endedOn: positions.endedOn })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(eq(positions.personId, id))
    .all();

describe('email auto-log', () => {
  it('keeps only emails with people here and logs them as touches', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@stripe.com', 'Stripe');
    const r = ingestEmails(
      db,
      [
        mail({ from: { email: 'sarah@stripe.com', name: 'Sarah Chen' }, date: daysAgo(3) }),
        mail({ from: { email: 'stranger@x.com' }, date: daysAgo(3) }),
        mail({ from: { email: 'news@stripe.com' }, date: daysAgo(2), bulk: true }),
        mail({ from: { email: 'no-reply@stripe.com' }, date: daysAgo(2) }),
        mail({
          from: { email: ME },
          to: [{ email: 'SARAH@stripe.com' }],
          subject: 'Lunch?',
          date: daysAgo(1),
        }),
      ],
      opts,
    );
    expect(r).toMatchObject({ seen: 5, stored: 2, logged: 2 });
    const t = touchesOf(sarah);
    expect(t).toHaveLength(2);
    expect(t.every((x) => x.kind === 'email')).toBe(true);
    expect(t.map((x) => x.body).sort()).toEqual(['Lunch?', 'Sarah wrote: Hello']);
    const p = db.select().from(people).where(eq(people.id, sarah)).get()!;
    expect(p.lastTouchAt!.getTime()).toBe(daysAgo(1).getTime());

    // Running again adds nothing.
    expect(
      ingestEmails(
        db,
        [mail({ messageId: '<m1@test>', from: { email: 'sarah@stripe.com' }, date: daysAgo(3) })],
        opts,
      ),
    ).toMatchObject({ stored: 0, logged: 0 });
  });

  it('logs one touch per conversation per day', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@stripe.com');
    const tom = person('Tom', 'Ray', 'tom@acme.com');
    ingestEmails(
      db,
      [
        mail({ messageId: '<a@x>', from: { email: 'sarah@stripe.com' }, date: daysAgo(2, 9) }),
        mail({
          messageId: '<b@x>',
          inReplyTo: '<a@x>',
          references: ['<a@x>'],
          from: { email: ME },
          to: [{ email: 'sarah@stripe.com' }],
          cc: [{ email: 'tom@acme.com' }],
          date: daysAgo(2, 11),
        }),
        mail({
          messageId: '<c@x>',
          references: ['<a@x>', '<b@x>'],
          from: { email: 'sarah@stripe.com' },
          date: daysAgo(1, 9),
        }),
      ],
      opts,
    );
    expect(touchesOf(sarah)).toHaveLength(2); // day one (both emails), day two
    expect(touchesOf(tom)).toHaveLength(1); // joined day one's touch
    const threads = new Set(
      db
        .select()
        .from(emailMessages)
        .all()
        .map((e) => e.threadKey),
    );
    expect(threads.size).toBe(1);
  });

  it('can skip logging touches', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@stripe.com');
    const r = ingestEmails(db, [mail({ from: { email: 'sarah@stripe.com' }, date: daysAgo(1) })], {
      ...opts,
      logTouches: false,
    });
    expect(r).toMatchObject({ stored: 1, logged: 0 });
    expect(touchesOf(sarah)).toHaveLength(0);
    expect(personEmail(db, sarah).last?.subject).toBe('Hello');
  });

  it('finds what you haven’t answered, and forgets it once answered or handled', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@stripe.com');
    const tom = person('Tom', 'Ray', 'tom@acme.com');
    ingestEmails(
      db,
      [
        mail({
          messageId: '<s1@x>',
          threadId: 's',
          from: { email: 'sarah@stripe.com' },
          subject: 'Intro?',
          text: 'Can you intro me to Ana?\n\nSarah',
          date: daysAgo(4),
        }),
        mail({
          messageId: '<t1@x>',
          threadId: 't',
          from: { email: 'tom@acme.com' },
          subject: 'Dinner',
          date: daysAgo(3),
        }),
        mail({
          messageId: '<t2@x>',
          threadId: 't',
          from: { email: ME },
          to: [{ email: 'tom@acme.com' }],
          subject: 'Re: Dinner',
          date: daysAgo(2),
        }),
        mail({
          messageId: '<old@x>',
          threadId: 'o',
          from: { email: 'tom@acme.com' },
          subject: 'Old',
          date: daysAgo(90),
        }),
      ],
      opts,
    );
    const waiting = unansweredEmails(db, { now: NOW });
    expect(waiting.map((w) => w.subject)).toEqual(['Intro?']);
    expect(waiting[0]).toMatchObject({
      personId: sarah,
      personName: 'Sarah Chen',
      snippet: 'Can you intro me to Ana? Sarah',
    });

    const card = personEmail(db, sarah, NOW);
    expect(card.unanswered).toHaveLength(1);
    expect(card.last?.direction).toBe('in');
    expect(personEmail(db, tom, NOW).last).toMatchObject({
      direction: 'out',
      subject: 'Re: Dinner',
    });

    setEmailHandled(db, waiting[0]!.id, true);
    expect(unansweredEmails(db, { now: NOW })).toHaveLength(0);
    setEmailHandled(db, waiting[0]!.id, false);
    expect(unansweredEmails(db, { now: NOW })).toHaveLength(1);
  });

  it('lets the mailbox reader skip mail with nobody here', () => {
    person('Sarah', 'Chen', 'sarah@stripe.com');
    const want = emailFilter(db, [ME]);
    expect(want(mail({ from: { email: 'sarah@stripe.com' }, date: NOW }))).toBe(true);
    expect(
      want(mail({ from: { email: ME }, to: [{ email: 'Sarah@Stripe.com' }], date: NOW })),
    ).toBe(true);
    expect(want(mail({ from: { email: 'x@y.com' }, date: NOW }))).toBe(false);
    expect(want(mail({ from: { email: 'sarah@figma.com', name: 'Sarah Chen' }, date: NOW }))).toBe(
      true,
    );
  });

  it('moves emails along when people are merged', () => {
    const a = person('Sarah', 'Chen', 'sarah@stripe.com');
    const b = person('Sarah', 'C', 'sarah@gmail.com');
    ingestEmails(db, [mail({ from: { email: 'sarah@gmail.com' }, date: daysAgo(1) })], opts);
    m.mergePeople(db, a, b, {});
    expect(
      db
        .select()
        .from(emailPeople)
        .all()
        .map((r) => r.personId),
    ).toEqual([a]);
  });
});

describe('job-change radar', () => {
  const sig = 'Great to hear from you!\n\nSarah Chen\nHead of Design | Figma\nsarah@figma.com';

  it('suggests a move from a new signature and applies it when accepted', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@gmail.com', 'Stripe');
    const r = ingestEmails(
      db,
      [
        mail({
          from: { email: 'sarah@gmail.com', name: 'Sarah Chen' },
          text: sig,
          date: daysAgo(2),
        }),
      ],
      opts,
    );
    expect(r.jobChanges).toBe(1);
    expect(pendingCounts(db).job_change).toBe(1);
    const s = pendingSuggestions(db, 'job_change')[0]!;
    expect(s.payload).toMatchObject({
      company: 'Figma',
      title: 'Head of Design',
      previousCompany: 'Stripe',
      via: 'email',
    });
    expect(pendingJobChange(db, sarah)?.id).toBe(s.id);

    const res = acceptSuggestion(db, s.id)!;
    const jobs = jobsOf(sarah);
    expect(jobs.find((j) => j.company === 'Stripe')!.endedOn).toMatch(/^\d{4}-\d{2}$/);
    expect(jobs.find((j) => j.company === 'Figma')).toMatchObject({
      title: 'Head of Design',
      endedOn: null,
    });
    expect(db.select().from(talkingPoints).all()[0]!.body).toBe(
      'Congratulate them on the new job at Figma',
    );

    // Undo puts everything back.
    undoJobChange(db, res.jobChange!);
    reopenSuggestion(db, s.id);
    expect(jobsOf(sarah)).toEqual([{ company: 'Stripe', title: null, endedOn: null }]);
    expect(db.select().from(talkingPoints).all()).toHaveLength(0);
    expect(pendingCounts(db).job_change).toBe(1);

    // Without the congrats.
    acceptSuggestion(db, s.id, { congrats: false });
    expect(db.select().from(talkingPoints).all()).toHaveLength(0);
  });

  it('needs the signature to agree with a work address', () => {
    person('Sarah', 'Chen', 'sarah@stripe.com', 'Stripe');
    const r = ingestEmails(
      db,
      [mail({ from: { email: 'sarah@stripe.com' }, text: sig, date: daysAgo(2) })],
      opts,
    );
    expect(r.jobChanges).toBe(0);
  });

  it('says nothing when the signature shows their current or a past job', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@gmail.com', 'Figma');
    ingestEmails(
      db,
      [mail({ from: { email: 'sarah@gmail.com' }, text: sig, date: daysAgo(2) })],
      opts,
    );
    expect(pendingCounts(db).job_change).toBe(0);

    m.addPosition(db, sarah, { company: 'Notion', title: 'Designer' });
    db.update(positions).set({ endedOn: '2025-06' }).where(eq(positions.title, 'Designer')).run();
    const old = 'Hi\n\nSarah Chen\nDesigner, Notion';
    ingestEmails(
      db,
      [mail({ from: { email: 'sarah@gmail.com' }, text: old, date: daysAgo(1) })],
      opts,
    );
    expect(pendingCounts(db).job_change).toBe(0);
  });

  it('ignores emails older than the job you typed in', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@gmail.com', 'Stripe');
    db.update(positions)
      .set({ createdAt: daysAgo(1) })
      .where(eq(positions.personId, sarah))
      .run();
    ingestEmails(
      db,
      [mail({ from: { email: 'sarah@gmail.com' }, text: sig, date: daysAgo(5) })],
      opts,
    );
    expect(pendingCounts(db).job_change).toBe(0);
  });

  it('spots someone writing from a new work address, by full name', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@stripe.com', 'Stripe');
    const r = ingestEmails(
      db,
      [
        mail({
          from: { email: 'sarah@figma.com', name: 'Sarah Chen' },
          text: 'Hi!\n\nS',
          date: daysAgo(1),
        }),
      ],
      opts,
    );
    expect(r).toMatchObject({ stored: 0, jobChanges: 1 });
    const s = pendingSuggestions(db, 'job_change')[0]!;
    expect(s.payload).toMatchObject({
      company: 'Figma',
      email: 'sarah@figma.com',
      evidence: 'Wrote from sarah@figma.com',
    });
    acceptSuggestion(db, s.id);
    const emails = db.select().from(contactMethods).where(eq(contactMethods.personId, sarah)).all();
    expect(emails.map((e) => e.value).sort()).toEqual(['sarah@figma.com', 'sarah@stripe.com']);

    // Now their mail from the new address is logged.
    expect(
      ingestEmails(db, [mail({ from: { email: 'sarah@figma.com' }, date: daysAgo(0, 1) })], opts)
        .stored,
    ).toBe(1);
  });

  it('doesn’t guess between two people with the same name', () => {
    person('Sarah', 'Chen', 'sarah@stripe.com', 'Stripe');
    person('Sarah', 'Chen', 'schen@acme.com', 'Acme');
    const r = ingestEmails(
      db,
      [mail({ from: { email: 'sarah@figma.com', name: 'Sarah Chen' }, date: daysAgo(1) })],
      opts,
    );
    expect(r.jobChanges).toBe(0);
  });

  it('keeps a dismissal, and keeps only the newest guess', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@gmail.com', 'Stripe');
    const f = (company: string, d: Date) =>
      considerJobChange(db, sarah, { company, via: 'email', evidence: 'x', seenAt: d });
    expect(f('Figma', daysAgo(5))).toBe(true);
    expect(f('Linear', daysAgo(2))).toBe(true);
    expect(pendingSuggestions(db, 'job_change').map((s) => s.payload.company)).toEqual(['Linear']);
    expect(f('Figma', daysAgo(4))).toBe(false); // older than the pending guess

    dismissSuggestion(db, pendingSuggestions(db, 'job_change')[0]!.id);
    expect(f('Linear', daysAgo(1))).toBe(false);
    expect(pendingCounts(db).job_change).toBe(0);
  });

  it('reads LinkedIn re-imports', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@stripe.com', 'Stripe');
    const tom = person('Tom', 'Ray', 'tom@acme.com', 'Acme, Inc.');
    const n = radarFromImport(db, [
      { personId: sarah, company: 'Figma', title: 'Head of Design' },
      { personId: tom, company: 'Acme', title: 'CEO' },
    ]);
    expect(n).toBe(1);
    expect(pendingSuggestions(db, 'job_change')[0]!.payload).toMatchObject({
      company: 'Figma',
      via: 'linkedin',
      evidence: 'LinkedIn: Head of Design at Figma',
    });
  });
});

describe('email settings', () => {
  const secret = 'x'.repeat(40);

  it('stores the password encrypted, without the spaces Google adds', () => {
    const s = saveEmailSettings(
      db,
      {
        provider: 'gmail',
        user: 'Me@Gmail.com',
        password: 'abcd efgh ijkl mnop',
        aliases: ['ME@work.com'],
      },
      secret,
    );
    expect(s).toMatchObject({
      host: 'imap.gmail.com',
      port: 993,
      hasPassword: true,
      enabled: false,
      logTouches: true,
      radar: true,
    });
    expect(myAddresses(db)).toEqual(['me@gmail.com', 'me@work.com']);
    const raw = JSON.stringify(
      db.$client.prepare("select value from app_settings where key = 'email'").get(),
    );
    expect(raw).not.toContain('abcd');
    const stored = JSON.parse(
      (
        db.$client.prepare("select value from app_settings where key = 'email'").get() as {
          value: string;
        }
      ).value,
    );
    expect(decryptPassword(stored.password, secret)).toBe('abcdefghijklmnop');
    expect(decryptPassword(encryptPassword('p', secret), 'y'.repeat(40))).toBeNull();
  });

  it('checks what you type', () => {
    expect(() => saveEmailSettings(db, { provider: 'nope' }, secret)).toThrow(/provider/);
    expect(() => saveEmailSettings(db, { user: 'not an email' }, secret)).toThrow(/email address/);
    expect(() => saveEmailSettings(db, { aliases: ['x'] }, secret)).toThrow(/isn’t an email/);
    expect(() => saveEmailSettings(db, { provider: 'other', enabled: true }, secret)).toThrow(
      /IMAP server/,
    );
    expect(getEmailSettings(db).provider).toBe('gmail');
  });

  it('explains connection errors', () => {
    expect(friendlyError({ authenticationFailed: true }, 'imap.gmail.com')).toMatch(/app password/);
    expect(friendlyError({ code: 'ENOTFOUND' }, 'imap.nope.com')).toMatch(
      /Couldn’t find imap.nope.com/,
    );
    expect(friendlyError({ code: 'ECONNREFUSED' }, 'h')).toMatch(/refused/);
  });
});
