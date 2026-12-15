import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  importantDates,
  jobs,
  notifications,
  openSqlite,
  people,
  reminders,
  upgradeOpen,
  type Database,
  type NotificationRow,
} from '@crm/db';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  deliveryTime,
  digestText,
  inQuietHours,
  localClock,
  normalizeNotificationSettings,
  type NotificationSettings,
} from '@crm/core/shared';
import { ackMac, notifyTick, pendingForMac, type Senders } from '../src/server/notify/engine';
import { openSecret, saveNotifySettings, sealSecret } from '../src/server/notify/settings';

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
let pushed: NotificationRow[];
let emailed: string[];
const senders: Senders = {
  push: async (_db, n) => void pushed.push(n),
  email: async (_s, msg) => void emailed.push(msg.subject),
};

const settings = (over: Partial<NotificationSettings> = {}): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  timeZone: 'America/New_York',
  ...over,
});

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
  pushed = [];
  emailed = [];
  process.env.APP_SECRET = 'test-secret-test-secret-test-secret';
});

// 2026-12-15 in New York (UTC-5).
const at = (hhmm: string, day = '2026-12-15') => new Date(`${day}T${hhmm}:00-05:00`);

describe('clock and quiet hours', () => {
  it('reads the local day and minute', () => {
    expect(localClock(at('08:05'), 'America/New_York')).toEqual({
      day: '2026-12-15',
      minutes: 485,
    });
    expect(localClock(at('23:30'), 'UTC').day).toBe('2026-12-16');
  });

  it('handles quiet hours across midnight', () => {
    const q = { enabled: true, start: '21:30', end: '07:30' };
    expect(inQuietHours(22 * 60, q)).toBe(true);
    expect(inQuietHours(3 * 60, q)).toBe(true);
    expect(inQuietHours(7 * 60 + 30, q)).toBe(false);
    expect(inQuietHours(12 * 60, q)).toBe(false);
    expect(inQuietHours(22 * 60, { ...q, enabled: false })).toBe(false);
    expect(inQuietHours(13 * 60, { enabled: true, start: '12:00', end: '14:00' })).toBe(true);
  });

  it('holds notifications until quiet hours end', () => {
    const s = settings();
    expect(deliveryTime(at('12:00'), s)).toEqual(at('12:00'));
    expect(deliveryTime(at('23:00'), s)).toEqual(at('07:30', '2026-12-16'));
  });

  it('fills in bad settings from the defaults', () => {
    const s = normalizeNotificationSettings(
      { timeZone: 'Mars/Base', digest: { time: '25:00' }, email: { port: 'x' } },
      'Europe/London',
    );
    expect(s.timeZone).toBe('Europe/London');
    expect(s.digest.time).toBe('08:00');
    expect(s.email.port).toBe(587);
  });
});

describe('digest words', () => {
  it('summarises people, reminders and dates', () => {
    const t = digestText({
      due: [
        { id: '1', name: 'Ana Ruiz', dueInDays: -3 },
        { id: '2', name: 'Ben Ode', dueInDays: 0 },
      ],
      reminders: [{ id: 'r', title: 'Send the deck', lateBy: 0, person: null }],
      dates: [
        {
          kind: 'birthday',
          label: null,
          daysAway: 0,
          year: 1996,
          nextYear: 2026,
          person: { id: 'p', name: 'Mia Chen', firstName: 'Mia' },
        },
      ],
    });
    expect(t.title).toBe('2 people to catch up with');
    expect(t.body).toBe(
      "Catch up with Ana Ruiz and Ben Ode · Mia's birthday today (turns 30) · Reminder: Send the deck",
    );
    expect(t.sections.map((s) => s.heading)).toEqual(['Catch up with', 'Coming up', 'Reminders']);
    expect(t.sections[0]!.lines[0]).toBe('Ana Ruiz, 3 days overdue');
  });

  it('is empty on a quiet day', () => {
    expect(digestText({ due: [], reminders: [], dates: [] }).empty).toBe(true);
  });
});

describe('engine', () => {
  function seed() {
    const ana = db
      .insert(people)
      .values({
        firstName: 'Ana',
        lastName: 'Ruiz',
        cadenceDays: 14,
        lastTouchAt: new Date('2026-11-01'),
      })
      .returning()
      .get();
    db.insert(reminders)
      .values({ title: 'Call about the move', dueOn: '2026-12-15', personId: ana.id })
      .run();
    db.insert(reminders).values({ title: 'Old one', dueOn: '2026-12-01' }).run();
    db.insert(importantDates)
      .values({ personId: ana.id, kind: 'birthday', month: 12, day: 15, year: 1990 })
      .run();
    db.insert(importantDates)
      .values({ personId: ana.id, kind: 'anniversary', month: 12, day: 22, remindDaysBefore: 7 })
      .run();
    return ana;
  }

  it('sends nothing before the digest time', async () => {
    seed();
    saveNotifySettings(db, settings());
    await notifyTick(db, senders, at('07:59'));
    expect(pushed).toHaveLength(0);
  });

  it('sends the digest once, then the alerts, each once a day', async () => {
    seed();
    saveNotifySettings(db, settings());
    await notifyTick(db, senders, at('08:00'));
    expect(pushed.map((n) => n.kind)).toEqual(['digest']);
    expect(pushed[0]!.title).toBe('1 person to catch up with');
    await notifyTick(db, senders, at('08:30'));
    expect(pushed).toHaveLength(1);

    await notifyTick(db, senders, at('09:00'));
    const alerts = pushed.slice(1);
    // The reminder due today (not the old one), the birthday today and the
    // anniversary at its 7-day lead.
    expect(alerts.map((n) => n.kind).sort()).toEqual(['date', 'date', 'reminder']);
    expect(alerts.find((n) => n.kind === 'reminder')!.body).toBe('Call about the move');
    expect(alerts.map((n) => n.body)).toContain("Ana's birthday today (turns 36)");
    await notifyTick(db, senders, at('10:00'));
    expect(pushed).toHaveLength(4);
  });

  it('holds alerts made in quiet hours and sends them after', async () => {
    seed();
    saveNotifySettings(db, settings({ quiet: { enabled: true, start: '06:00', end: '10:00' } }));
    await notifyTick(db, senders, at('09:00'));
    expect(pushed).toHaveLength(0);
    expect(db.select().from(notifications).all().length).toBeGreaterThan(0);
    await notifyTick(db, senders, at('10:00'));
    expect(pushed.length).toBe(4);
  });

  it('skips a digest the server was too late for', async () => {
    seed();
    saveNotifySettings(db, settings({ alerts: { enabled: false, time: '09:00' } }));
    await notifyTick(db, senders, at('15:00'));
    expect(pushed).toHaveLength(0);
  });

  it('queues the digest email only when email is on', async () => {
    seed();
    saveNotifySettings(db, settings({ channels: { push: false, mac: true, email: true } }));
    await notifyTick(db, senders, at('08:00'));
    expect(pushed).toHaveLength(0);
    expect(emailed).toEqual(['1 person to catch up with · Tuesday, December 15']);
    expect(db.select().from(notifications).get()!.emailSentAt).not.toBeNull();
  });

  it('retries a failed email', async () => {
    seed();
    saveNotifySettings(db, settings({ channels: { push: false, mac: false, email: true } }));
    const failing: Senders = {
      ...senders,
      email: async () => {
        throw new Error('535 auth');
      },
    };
    await notifyTick(db, failing, at('08:00'));
    const job = db
      .select()
      .from(jobs)
      .all()
      .find((j) => j.kind === 'notify:email')!;
    expect(job.doneAt).toBeNull();
    expect(job.lastError).toBe('535 auth');
  });

  it('hands notifications to the Mac app until it acknowledges them', async () => {
    seed();
    saveNotifySettings(db, settings({ channels: { push: false, mac: true, email: false } }));
    await notifyTick(db, senders, at('08:00'));
    const items = pendingForMac(db, at('08:01'));
    expect(items).toHaveLength(1);
    ackMac(
      db,
      items.map((i) => i.id),
      at('08:01'),
    );
    expect(pendingForMac(db, at('08:02'))).toHaveLength(0);
  });

  it('gives the Mac app nothing when it is turned off', async () => {
    seed();
    saveNotifySettings(db, settings({ channels: { push: true, mac: false, email: false } }));
    await notifyTick(db, senders, at('08:00'));
    expect(pendingForMac(db, at('08:01'))).toHaveLength(0);
  });
});

describe('stored SMTP password', () => {
  it('round-trips, and fails closed with another secret', () => {
    const sealed = sealSecret('hunter2');
    expect(sealed).not.toContain('hunter2');
    expect(openSecret(sealed)).toBe('hunter2');
    process.env.APP_SECRET = 'a-different-secret-a-different-secret';
    expect(openSecret(sealed)).toBeNull();
  });
});
