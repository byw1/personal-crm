/**
 * The sample workspace: ten made-up people with jobs, notes, touches,
 * birthdays and reminders, so a new install has something to click around
 * in. Everything it adds can be taken out again in one go, without touching
 * anything you added yourself.
 *
 * How it tells sample rows from yours:
 * - People are created with `source = 'sample'`.
 * - Companies and tags it had to create are listed in the `sample.workspace`
 *   setting (a company you already had is reused, and never removed).
 * - Notes, touches, reminders, dates and so on hang off those people and go
 *   with them (foreign keys cascade). A touch you logged with a sample person
 *   and one of your own stays, minus the sample person.
 *
 * No migration: it only uses columns that already exist.
 */
import {
  and,
  companies,
  eq,
  getSetting,
  inArray,
  isNull,
  notes,
  people,
  personTags,
  companyTags,
  positions,
  reminders,
  setSetting,
  sql,
  tags,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { addDays, mentionToken, todayIn } from '@crm/core';
import * as m from './mutations';

export const SAMPLE_SOURCE = 'sample';
export const SAMPLE_SETTING = 'sample.workspace';

interface SampleState {
  loadedAt: number;
  companyIds: string[];
  tagIds: string[];
}

export interface SampleStatus {
  loaded: boolean;
  /** Sample people still in the CRM (some may have been deleted by hand). */
  people: number;
  loadedAt: Date | null;
}

export function sampleStatus(db: Database): SampleStatus {
  const state = getSetting<SampleState>(db, SAMPLE_SETTING);
  const n =
    db
      .select({ n: sql<number>`count(*)` })
      .from(people)
      .where(and(eq(people.source, SAMPLE_SOURCE), isNull(people.deletedAt)))
      .get()?.n ?? 0;
  return { loaded: !!state || n > 0, people: n, loadedAt: state ? new Date(state.loadedAt) : null };
}

// ─── The cast ────────────────────────────────────────────────────────────────

type Circle = 'cir_inner' | 'cir_close' | 'cir_network' | 'cir_acquaintance';

interface SamplePerson {
  key: string;
  first: string;
  last: string;
  circle: Circle | null;
  company?: string;
  title?: string;
  email?: string;
  city?: string;
  howWeMet?: string;
  summary?: string;
  tags?: string[];
  starred?: boolean;
  /** Days ago of each logged touch (newest decides when they're due). */
  touches?: { daysAgo: number; kind: m.TouchKind; body?: string }[];
  /** Birthday this many days from today (so the Today card has something). */
  birthdayIn?: number;
  birthYear?: number;
  talkingPoints?: string[];
}

const CAST: SamplePerson[] = [
  {
    key: 'maya',
    first: 'Maya',
    last: 'Okafor',
    circle: 'cir_inner',
    company: 'Lumen Health',
    title: 'Head of Product',
    email: 'maya@example.com',
    city: 'Oakland',
    howWeMet: 'Roommates in college',
    summary: 'Oldest friend. Training for her first marathon.',
    tags: ['friends', 'running'],
    starred: true,
    touches: [
      { daysAgo: 19, kind: 'call', body: 'Caught up on the new job. Marathon is in March.' },
      { daysAgo: 48, kind: 'meet', body: 'Dinner at that Ethiopian place on Telegraph.' },
    ],
    birthdayIn: 4,
    birthYear: 1991,
    talkingPoints: ['Ask how the long runs are going'],
  },
  {
    key: 'jonah',
    first: 'Jonah',
    last: 'Reyes',
    circle: 'cir_inner',
    email: 'jonah@example.com',
    city: 'Brooklyn',
    howWeMet: 'Brother-in-law',
    summary: 'My sister’s husband. Just had a baby (Ava).',
    tags: ['family'],
    starred: true,
    touches: [{ daysAgo: 6, kind: 'video', body: 'Met Ava over FaceTime!' }],
    talkingPoints: ['Send the baby book we talked about'],
  },
  {
    key: 'priya',
    first: 'Priya',
    last: 'Shah',
    circle: 'cir_close',
    company: 'Northwind Ventures',
    title: 'Partner',
    email: 'priya@example.com',
    city: 'San Francisco',
    howWeMet: 'Intro from Maya at a dinner',
    summary: 'Investor. Generous with intros; likes hearing what I’m building.',
    tags: ['work', 'investors'],
    touches: [{ daysAgo: 41, kind: 'meet', body: 'Coffee. She offered to intro me to Sam.' }],
    talkingPoints: ['Thank her for the intro to Sam', 'Share the Q1 update'],
  },
  {
    key: 'sam',
    first: 'Sam',
    last: 'Lindqvist',
    circle: 'cir_network',
    company: 'Lumen Health',
    title: 'Staff Engineer',
    email: 'sam@example.com',
    city: 'Stockholm',
    howWeMet: 'Priya introduced us',
    tags: ['work'],
    touches: [
      { daysAgo: 12, kind: 'email', body: 'Sent over the deck; he’ll reply after his trip.' },
    ],
  },
  {
    key: 'lena',
    first: 'Lena',
    last: 'Fischer',
    circle: 'cir_close',
    city: 'Berlin',
    howWeMet: 'Climbing gym, 2022',
    summary: 'Climbing partner before she moved back to Berlin.',
    tags: ['friends', 'climbing'],
    touches: [{ daysAgo: 64, kind: 'text', body: 'Sent photos from the Yosemite trip.' }],
    birthdayIn: 11,
  },
  {
    key: 'marcus',
    first: 'Marcus',
    last: 'Bell',
    circle: 'cir_network',
    company: 'Brightline Studio',
    title: 'Founder',
    email: 'marcus@example.com',
    city: 'Austin',
    howWeMet: 'Spoke on the same panel at a conference',
    tags: ['work'],
    touches: [{ daysAgo: 103, kind: 'meet', body: 'Panel at the design conference.' }],
  },
  {
    key: 'aiko',
    first: 'Aiko',
    last: 'Tanaka',
    circle: 'cir_close',
    company: 'Brightline Studio',
    title: 'Design Lead',
    email: 'aiko@example.com',
    city: 'Austin',
    howWeMet: 'Worked together at my first job',
    tags: ['work', 'friends'],
    touches: [{ daysAgo: 22, kind: 'call', body: 'Thinking about going freelance.' }],
    talkingPoints: ['Did she decide about freelancing?'],
  },
  {
    key: 'diego',
    first: 'Diego',
    last: 'Morales',
    circle: 'cir_inner',
    city: 'Oakland',
    howWeMet: 'Neighbours',
    summary: 'Next door. Waters the plants when I travel.',
    tags: ['friends'],
    touches: [{ daysAgo: 3, kind: 'meet', body: 'BBQ in his yard.' }],
  },
  {
    key: 'grace',
    first: 'Grace',
    last: 'Kim',
    circle: 'cir_network',
    company: 'Northwind Ventures',
    title: 'Associate',
    email: 'grace@example.com',
    city: 'San Francisco',
    tags: ['investors'],
  },
  {
    key: 'tom',
    first: 'Tom',
    last: 'Achterberg',
    circle: 'cir_acquaintance',
    company: 'Harbor Coffee',
    title: 'Owner',
    city: 'Oakland',
    howWeMet: 'My regular coffee spot',
  },
];

// ─── Load ────────────────────────────────────────────────────────────────────

const DAY = 864e5;

/**
 * Add the sample people. Refuses if they're already here. Returns how many
 * people it added.
 */
export function loadSampleWorkspace(db: Database, now = new Date()): number {
  if (sampleStatus(db).loaded) throw new m.InputError('The sample people are already here.');
  const today = todayIn(undefined, now);

  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const companiesBefore = new Set(
      t
        .select({ id: companies.id })
        .from(companies)
        .all()
        .map((r) => r.id),
    );
    const tagsBefore = new Set(
      t
        .select({ id: tags.id })
        .from(tags)
        .all()
        .map((r) => r.id),
    );
    const ids: Record<string, string> = {};

    for (const p of CAST) {
      const id = m.createPerson(t, {
        firstName: p.first,
        lastName: p.last,
        company: p.company,
        title: p.title,
        email: p.email,
        city: p.city,
        circleId: p.circle,
        howWeMet: p.howWeMet,
        source: SAMPLE_SOURCE,
      });
      ids[p.key] = id;
      // Added a while ago, so someone with no touches counts as due.
      t.update(people)
        .set({
          summary: p.summary ?? null,
          starred: p.starred ?? false,
          createdAt: new Date(now.getTime() - 120 * DAY),
        })
        .where(eq(people.id, id))
        .run();
      if (p.tags?.length) m.setPersonTags(t, id, p.tags);
      if (p.birthdayIn !== undefined) {
        const [, mo, d] = addDays(today, p.birthdayIn).split('-').map(Number);
        m.addImportantDate(t, id, { kind: 'birthday', month: mo!, day: d!, year: p.birthYear });
      }
      for (const tp of p.talkingPoints ?? []) m.addTalkingPoint(t, id, tp);
    }

    for (const p of CAST) {
      for (const touch of p.touches ?? []) {
        m.logTouch(t, {
          personIds: [ids[p.key]!],
          kind: touch.kind,
          occurredAt: new Date(now.getTime() - touch.daysAgo * DAY),
          body: touch.body,
        });
      }
    }

    // A shared touch, notes with @mentions, and reminders.
    m.logTouch(t, {
      personIds: [ids.maya!, ids.diego!],
      kind: 'meet',
      occurredAt: new Date(now.getTime() - 33 * DAY),
      body: 'Board games at Diego’s.',
    });
    const mention = (key: string) => {
      const p = CAST.find((c) => c.key === key)!;
      return mentionToken(`${p.first} ${p.last}`, ids[key]!);
    };
    m.createNote(t, {
      personId: ids.priya!,
      body: `Always ask about her kids (Leo and June). Introduced me to ${mention('sam')}; worth looping ${mention('grace')} in on the next update.`,
      pinned: true,
    });
    m.createNote(t, {
      personId: ids.maya!,
      body: 'Gift ideas: a running vest, the new Zadie Smith novel.',
    });
    m.createNote(t, {
      personId: ids.aiko!,
      body: `Thinking about going freelance. ${mention('marcus')} might have work for her.`,
    });
    m.addReminder(t, {
      personId: ids.jonah!,
      title: 'Send the baby book',
      dueOn: today,
    });
    m.addReminder(t, {
      personId: ids.priya!,
      title: 'Send Priya the Q1 update',
      dueOn: addDays(today, 6),
    });
    m.addReminder(t, {
      personId: ids.lena!,
      title: 'Ask Lena about visiting in the spring',
      dueOn: addDays(today, -1),
    });

    const companyIds = t
      .select({ id: companies.id })
      .from(companies)
      .all()
      .map((r) => r.id)
      .filter((id) => !companiesBefore.has(id));
    const tagIds = t
      .select({ id: tags.id })
      .from(tags)
      .all()
      .map((r) => r.id)
      .filter((id) => !tagsBefore.has(id));
    // Same connection, so this is inside the transaction too.
    setSetting(db, SAMPLE_SETTING, {
      loadedAt: now.getTime(),
      companyIds,
      tagIds,
    } satisfies SampleState);
    return CAST.length;
  });
}

// ─── Remove ──────────────────────────────────────────────────────────────────

/**
 * Delete the sample people for good (trash included), the companies and tags
 * the sample created if nothing of yours uses them, and their notes, touches
 * and reminders. Returns how many people it removed.
 */
export function removeSampleWorkspace(db: Database): number {
  const state = getSetting<SampleState>(db, SAMPLE_SETTING);
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const ids = t
      .select({ id: people.id })
      .from(people)
      .where(eq(people.source, SAMPLE_SOURCE))
      .all()
      .map((r) => r.id);

    if (ids.length) {
      const touchIds = t
        .selectDistinct({ id: touchPeople.touchId })
        .from(touchPeople)
        .where(inArray(touchPeople.personId, ids))
        .all()
        .map((r) => r.id);
      t.delete(people).where(inArray(people.id, ids)).run();
      if (touchIds.length) {
        t.delete(touches)
          .where(
            and(
              inArray(touches.id, touchIds),
              sql`not exists (select 1 from touch_people tp where tp.touch_id = touches.id)`,
            ),
          )
          .run();
      }
    }

    // Companies the sample made, unless something of yours now hangs off them.
    for (const id of state?.companyIds ?? []) {
      const used =
        t.select({ id: positions.id }).from(positions).where(eq(positions.companyId, id)).get() ??
        t.select({ id: notes.id }).from(notes).where(eq(notes.companyId, id)).get() ??
        t.select({ id: reminders.id }).from(reminders).where(eq(reminders.companyId, id)).get();
      if (!used) t.delete(companies).where(eq(companies.id, id)).run();
    }
    for (const id of state?.tagIds ?? []) {
      const used =
        t.select({ id: personTags.tagId }).from(personTags).where(eq(personTags.tagId, id)).get() ??
        t
          .select({ id: companyTags.tagId })
          .from(companyTags)
          .where(eq(companyTags.tagId, id))
          .get();
      if (!used) t.delete(tags).where(eq(tags.id, id)).run();
    }

    setSetting(db, SAMPLE_SETTING, undefined);
    return ids.length;
  });
}
