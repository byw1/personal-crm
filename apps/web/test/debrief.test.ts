import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  eq,
  isNull,
  notes,
  notifications,
  openSqlite,
  people,
  reminders,
  syncSuggestions,
  talkingPoints,
  touchPeople,
  touches,
  upgradeOpen,
  type Database,
} from '@crm/db';
import {
  cleanTranscript,
  DEFAULT_NOTIFICATION_SETTINGS,
  normalizeNotificationSettings,
  todayIn,
  addDays,
  transcriptSpeakers,
} from '@crm/core/shared';
import * as m from '../src/server/model/mutations';
import {
  dismissMeeting,
  draftDebrief,
  loadMeeting,
  logMeetingNow,
  meetingsToDebrief,
  meetingsToPing,
  queueTranscript,
  saveDebrief,
  undoDebrief,
} from '../src/server/model/debrief';
import { acceptSuggestion, syncCalendar, type CalendarEvent } from '../src/server/model/sync';
import { makeMeetingPings } from '../src/server/notify/engine';
import { aiDebrief } from '../src/server/ai/debrief';
import type { Complete, CompleteRequest } from '../src/server/ai/client';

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

const today = () => todayIn();

function person(firstName: string, lastName: string | null, email?: string) {
  return m.createPerson(db, { firstName, lastName, email: email ?? null });
}

function fake(answer: unknown) {
  const calls: CompleteRequest[] = [];
  const complete: Complete = async (req) => {
    calls.push(req);
    return typeof answer === 'string' ? answer : JSON.stringify(answer);
  };
  return { complete, calls };
}

describe('transcripts', () => {
  it('cleans WebVTT captions into one line per speaker turn', () => {
    const vtt = `WEBVTT

1
00:00:01.000 --> 00:00:04.000
<v Sarah Chen>Thanks for making time.</v>

2
00:00:04.500 --> 00:00:06.000
<v Sarah Chen>We just closed the round.</v>

3
00:00:06.500 --> 00:00:09.000
<v Tom Lee>Congrats! Send me the deck.</v>
`;
    expect(cleanTranscript(vtt)).toBe(
      'Sarah Chen: Thanks for making time. We just closed the round.\nTom Lee: Congrats! Send me the deck.',
    );
    expect(transcriptSpeakers(cleanTranscript(vtt))).toEqual(['Sarah Chen', 'Tom Lee']);
  });

  it('cleans SRT and timestamped notes, and skips generic speaker labels', () => {
    const srt = `1\n00:00:01,000 --> 00:00:02,000\nAna Ruiz: Hi\n\n2\n00:00:02,000 --> 00:00:03,000\nhow are you\n`;
    expect(cleanTranscript(srt)).toBe('Ana Ruiz: Hi how are you');
    const notesText = '[00:01] Speaker 1: hello\nSummary: good call\nAna: bye';
    expect(transcriptSpeakers(cleanTranscript(notesText))).toEqual(['Ana']);
  });
});

describe('drafting a debrief with the rules', () => {
  it('matches picked people and names in the text, with the kind and a follow-up', () => {
    const sarah = person('Sarah', 'Chen');
    const tom = person('Tom', 'Lee');
    const d = draftDebrief(
      db,
      {
        mode: 'voice',
        text: 'Dinner with Sarah, she got the Figma job. Follow up in 2 weeks',
        personIds: [tom],
      },
      { today: today() },
    );
    expect(d.source).toBe('rules');
    expect(d.kind).toBe('meet');
    expect(d.people.map((p) => p.action).sort()).toEqual([sarah, tom].sort());
    expect(d.sharedNote).toContain('Figma');
    const withReminder = d.people.find((p) => p.reminders.length);
    expect(withReminder?.reminders[0]!.dueOn).toBe(addDays(today(), 14));
  });

  it('offers to add someone new it can’t find', () => {
    const d = draftDebrief(
      db,
      { mode: 'voice', text: 'Coffee with Priya Patel' },
      { today: today() },
    );
    expect(d.people).toHaveLength(1);
    expect(d.people[0]).toMatchObject({ action: 'new', firstName: 'Priya', lastName: 'Patel' });
  });

  it('refuses an empty debrief with no one picked', () => {
    expect(() => draftDebrief(db, { mode: 'voice', text: '  ' }, { today: today() })).toThrow(
      m.InputError,
    );
  });

  it('matches transcript speakers, and leaves out strangers (often you)', () => {
    const sarah = person('Sarah', 'Chen');
    const d = draftDebrief(
      db,
      { mode: 'transcript', text: 'Sarah Chen: we closed the round\nWilliam Lee: congrats' },
      { today: today() },
    );
    expect(d.kind).toBe('video');
    expect(d.people.find((p) => p.text === 'Sarah Chen')?.action).toBe(sarah);
    expect(d.people.find((p) => p.text === 'William Lee')?.action).toBe('skip');
    expect(d.sharedNote).toContain('we closed the round');
  });
});

describe('drafting a debrief with Claude', () => {
  it('splits it per person and matches names; contact details are never sent', async () => {
    const sarah = person('Sarah', 'Chen', 'sarah@secret.example');
    const tom = person('Tom', 'Lee');
    const due = addDays(today(), 3);
    const { complete, calls } = fake({
      kind: 'meet',
      summary: 'Dinner at Nopa',
      people: [
        {
          name: 'Sarah',
          wasThere: true,
          note: 'Got the Figma job, starts in March.',
          talkingPoints: ['Ask how the first week at Figma went'],
          reminders: [
            { title: 'Send Sarah the book', dueOn: due },
            { title: 'Bad date', dueOn: 'next week' },
          ],
        },
        {
          name: 'Jess',
          wasThere: false,
          note: 'Moving to Denver.',
          talkingPoints: [],
          reminders: [],
        },
        { name: 'I', wasThere: true, note: null, talkingPoints: [], reminders: [] },
      ],
    });
    const ai = await aiDebrief(complete, {
      mode: 'voice',
      text: 'Dinner with Sarah and Tom at Nopa…',
      today: today(),
      knownNames: ['Tom Lee'],
    });
    expect(calls[0]!.prompt).toContain('Known to be there: Tom Lee');
    expect(calls[0]!.prompt).not.toContain('secret.example');
    expect(ai.people.map((p) => p.name)).toEqual(['Sarah', 'Jess']);
    expect(ai.people[0]!.reminders).toEqual([{ title: 'Send Sarah the book', dueOn: due }]);

    const d = draftDebrief(
      db,
      { mode: 'voice', text: 'x', personIds: [tom] },
      { ai, today: today() },
    );
    expect(d.source).toBe('ai');
    expect(d.summary).toBe('Dinner at Nopa');
    expect(d.sharedNote).toBeNull();
    const byText = Object.fromEntries(d.people.map((p) => [p.text, p]));
    expect(byText.Sarah!.action).toBe(sarah);
    expect(byText.Jess!.action).toBe('skip'); // unknown and only talked about
    expect(byText['Tom Lee']!.action).toBe(tom); // known, added though Claude skipped him
    expect(byText['Tom Lee']!.wasThere).toBe(true);
  });

  it('rejects a garbled answer', async () => {
    const { complete } = fake({ nope: true });
    await expect(
      aiDebrief(complete, { mode: 'voice', text: 'hi', today: today() }),
    ).rejects.toThrow(/didn’t make sense/);
  });
});

describe('saving a debrief', () => {
  it('writes the touch, notes, talking points, reminders and new people, and undoes it all', () => {
    const sarah = person('Sarah', 'Chen');
    const due = addDays(today(), 7);
    const r = saveDebrief(db, {
      kind: 'meet',
      day: today(),
      summary: 'Dinner at Nopa',
      sharedNote: null,
      people: [
        {
          action: sarah,
          wasThere: true,
          note: 'Got the Figma job.',
          talkingPoints: ['Ask about Figma'],
          reminders: [{ title: 'Send the book', dueOn: due }],
        },
        {
          action: 'new',
          firstName: 'Priya',
          lastName: 'Patel',
          wasThere: true,
          note: 'Runs a bakery.',
        },
        { action: 'skip', wasThere: true, note: 'ignored' },
      ],
    });
    expect(r.touchCreated).toBe(true);
    expect(r.created).toHaveLength(1);
    expect(r.noteIds).toHaveLength(2);
    const tp = db.select().from(touchPeople).where(eq(touchPeople.touchId, r.touchId!)).all();
    expect(tp.map((x) => x.personId).sort()).toEqual([sarah, r.created[0]].sort());
    expect(db.select().from(touches).get()!.body).toBe('Dinner at Nopa');
    const sarahNote = db.select().from(notes).where(eq(notes.personId, sarah)).get()!;
    expect(sarahNote).toMatchObject({ body: 'Got the Figma job.', touchId: r.touchId });
    expect(db.select().from(talkingPoints).all()).toHaveLength(1);
    expect(db.select().from(reminders).get()).toMatchObject({ title: 'Send the book', dueOn: due });
    expect(db.select().from(people).where(eq(people.id, sarah)).get()!.lastTouchAt).not.toBeNull();

    undoDebrief(db, r);
    expect(db.select().from(touches).where(isNull(touches.deletedAt)).all()).toHaveLength(0);
    expect(db.select().from(notes).where(isNull(notes.deletedAt)).all()).toHaveLength(0);
    expect(db.select().from(talkingPoints).all()).toHaveLength(0);
    expect(db.select().from(reminders).where(isNull(reminders.deletedAt)).all()).toHaveLength(0);
    expect(
      db
        .select()
        .from(people)
        .all()
        .map((p) => p.id),
    ).toEqual([sarah]);
    expect(db.select().from(people).where(eq(people.id, sarah)).get()!.lastTouchAt).toBeNull();
  });

  it('keeps one shared note on the first person, mentioning the rest', () => {
    const a = person('Ana', 'Ruiz');
    const b = person('Ben', 'Ode');
    const r = saveDebrief(db, {
      kind: null,
      day: today(),
      sharedNote: 'Talked about the trip',
      people: [
        { action: a, wasThere: true },
        { action: b, wasThere: true },
      ],
    });
    expect(r.touchId).toBeNull();
    const n = db.select().from(notes).get()!;
    expect(n.personId).toBe(a);
    expect(n.body).toContain(`@[Ben Ode](${b})`);
  });

  it('checks its input', () => {
    const a = person('Ana', null);
    const base = { kind: 'meet' as const, day: today(), people: [{ action: a, wasThere: true }] };
    expect(() => saveDebrief(db, { ...base, day: addDays(today(), 2) })).toThrow(/future/);
    expect(() =>
      saveDebrief(db, { ...base, people: [{ action: 'skip', wasThere: true }] }),
    ).toThrow(/at least one/);
    expect(() =>
      saveDebrief(db, {
        ...base,
        people: [
          { action: a, wasThere: true, reminders: [{ title: 'x', dueOn: addDays(today(), -3) }] },
        ],
      }),
    ).toThrow(/from today/);
    expect(() =>
      saveDebrief(db, { ...base, people: [{ action: 'per_nope', wasThere: true }] }),
    ).toThrow(/isn’t here/);
    expect(() => saveDebrief(db, { ...base, kind: null })).toThrow(/nothing ticked/);
  });
});

describe('after a meeting', () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
  const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'E1',
    title: 'Lunch',
    start: minutesAgo(70),
    end: minutesAgo(10),
    location: 'Nopa',
    attendees: [
      { email: 'me@me.com', me: true, status: 'accepted' },
      { email: 'sarah@example.com', name: 'Sarah', status: 'accepted' },
    ],
    ...over,
  });

  it('asks how it went once, and logging it with one tap resolves the meeting', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@example.com');
    syncCalendar(db, [event()]);
    const pings = meetingsToPing(db);
    expect(pings).toHaveLength(1);
    expect(pings[0]!.title).toBe('How did it go with Sarah?');
    expect(pings[0]!.url).toMatch(/^\/debrief\?meeting=sug_/);

    const s = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      quiet: { enabled: false, start: '22:00', end: '07:00' },
    };
    expect(makeMeetingPings(db, s, new Date())).toBe(1);
    expect(makeMeetingPings(db, s, new Date())).toBe(0);
    expect(db.select().from(notifications).get()).toMatchObject({ kind: 'meeting' });

    const meeting = meetingsToDebrief(db)[0]!;
    expect(meeting.people).toEqual([{ id: sarah, name: 'Sarah Chen' }]);
    const r = logMeetingNow(db, meeting.id);
    expect(r.touchCreated).toBe(true);
    expect(loadMeeting(db, meeting.id)!.status).toBe('accepted');
    expect(meetingsToDebrief(db)).toHaveLength(0);
    // Undo puts it back to waiting.
    undoDebrief(db, r);
    expect(loadMeeting(db, meeting.id)!.status).toBe('pending');
  });

  it('doesn’t ping for old meetings, or when turned off', () => {
    person('Sarah', 'Chen', 'sarah@example.com');
    syncCalendar(db, [event({ start: minutesAgo(60 * 20), end: minutesAgo(60 * 19) })]);
    expect(meetingsToPing(db)).toHaveLength(0);
    syncCalendar(db, [event({ id: 'E2' })]);
    const off = normalizeNotificationSettings({ meetings: { enabled: false } });
    expect(off.meetings.enabled).toBe(false);
    expect(normalizeNotificationSettings({}).meetings.enabled).toBe(true);
    expect(makeMeetingPings(db, off, new Date())).toBe(0);
  });

  it('a debrief of an auto-logged meeting adds notes to the same touch', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@example.com');
    db.$client
      .prepare(`insert into app_settings (key, value) values ('sync.settings', ?)`)
      .run(JSON.stringify({ autoLogMeetings: true, maxAttendees: 12 }));
    syncCalendar(db, [event()]);
    expect(meetingsToPing(db)).toHaveLength(1);
    const id = db.select().from(syncSuggestions).get()!.id;
    const meeting = loadMeeting(db, id)!;
    expect(meeting.touchId).not.toBeNull();
    const r = saveDebrief(db, {
      kind: 'meet',
      day: today(),
      meetingId: id,
      people: [{ action: sarah, wasThere: true, note: 'She’s hiring.' }],
    });
    expect(r.touchCreated).toBe(false);
    expect(r.touchId).toBe(meeting.touchId);
    expect(db.select().from(touches).all()).toHaveLength(1);
  });

  it('dismissing means it didn’t happen', () => {
    person('Sarah', 'Chen', 'sarah@example.com');
    syncCalendar(db, [event()]);
    const id = meetingsToDebrief(db)[0]!.id;
    expect(dismissMeeting(db, id)).toBe(true);
    expect(dismissMeeting(db, id)).toBe(false);
    expect(meetingsToPing(db)).toHaveLength(0);
  });
});

describe('meeting notes sent in', () => {
  it('waits to be sorted, matching attendees by email and name', () => {
    const sarah = person('Sarah', 'Chen', 'sarah@example.com');
    const tom = person('Tom', 'Lee');
    const q = queueTranscript(db, {
      title: 'Intro call',
      text: 'Sarah Chen: we closed the round\nTom Lee: nice',
      attendees: [{ email: 'SARAH@example.com' }, 'Stranger Person'],
      from: 'Granola',
    });
    expect(q.people.map((p) => p.id).sort()).toEqual([sarah, tom].sort());
    // Sent again: updates the same one.
    const again = queueTranscript(db, {
      title: 'Intro call',
      text: 'Sarah Chen: we closed the round\nTom Lee: nice',
    });
    expect(again.id).toBe(q.id);

    const pings = meetingsToPing(db);
    expect(pings.map((p) => p.title)).toEqual(['Meeting notes to sort']);
    // It can't be accepted blind from /suggestions.
    expect(() => acceptSuggestion(db, q.id)).toThrow(m.InputError);

    const d = draftDebrief(
      db,
      { mode: 'transcript', text: loadMeeting(db, q.id)!.text!, meetingId: q.id },
      { today: today() },
    );
    expect(d.people.filter((p) => p.action !== 'skip')).toHaveLength(2);
    saveDebrief(db, {
      kind: d.kind,
      day: d.day,
      summary: d.summary,
      sharedNote: d.sharedNote,
      meetingId: q.id,
      people: d.people.map((p) => ({ action: p.action, wasThere: p.wasThere })),
    });
    expect(loadMeeting(db, q.id)!.status).toBe('accepted');
    expect(db.select().from(notes).get()!.body).toContain('**Intro call**');
  });

  it('needs some text', () => {
    expect(() => queueTranscript(db, { text: '   ' })).toThrow(m.InputError);
  });
});
