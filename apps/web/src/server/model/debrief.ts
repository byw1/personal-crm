/**
 * Debriefs: say how a dinner went, answer "How did it go?" after a meeting,
 * or drop in a meeting transcript, and it becomes a touch, a note, talking
 * points and reminders for each person in it.
 *
 * The flow is always draft, review, save:
 *  1. `draftDebrief` reads the text, with Claude's reading when AI assist is
 *     on (server/ai/debrief.ts) or the built-in rules otherwise, and matches
 *     each name to someone here. Nothing is written.
 *  2. The page shows the draft; the person fixes names and unticks anything.
 *  3. `saveDebrief` writes what's left in one transaction, and `undoDebrief`
 *     takes it all back.
 *
 * Meetings come from the Mac app's calendar sync (`sync_suggestions`, kind
 * `meeting`). Transcripts sent in from outside (Zapier, a Shortcut, Granola)
 * wait in the same table as kind `transcript` until they're sorted.
 */
import { createHash } from 'node:crypto';
import {
  and,
  contactMethods,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  notes,
  or,
  people,
  syncSuggestions,
  talkingPoints,
  type Database,
} from '@crm/db';
import {
  addDays,
  cleanTranscript,
  fullName,
  mentionToken,
  MAX_TRANSCRIPT_CHARS,
  normalizeContact,
  parseCapture,
  parseDay,
  splitName,
  todayIn,
  transcriptSpeakers,
} from '@crm/core/shared';
import { candidatesFor, type CaptureCandidate } from './capture';
import {
  addReminder,
  addTalkingPoint,
  createNote,
  createPerson,
  deleteReminder,
  deleteTouch,
  InputError,
  logTouch,
  startOfDay,
  type TouchKind,
} from './mutations';
import type { MeetingPayload } from './sync';
import type { AiDebrief } from '../ai/debrief';

export type DebriefMode = 'voice' | 'transcript';
export const TRANSCRIPT_SOURCE = 'transcript';
const TOUCH_KINDS: TouchKind[] = ['meet', 'call', 'video', 'text', 'email', 'social', 'other'];

/** A meeting or sent-in transcript the debrief is about. */
export interface DebriefMeeting {
  id: string;
  kind: 'meeting' | 'transcript';
  status: 'pending' | 'accepted' | 'dismissed';
  title: string;
  /** ISO instants; a transcript may not know them. */
  start: string | null;
  end: string | null;
  location: string | null;
  touchKind: TouchKind;
  /** People here who were there. */
  people: { id: string; name: string }[];
  /** Attendees who aren't in the CRM. */
  others: number;
  /** Already logged (auto-logging, or accepted earlier): notes join that touch. */
  touchId: string | null;
  /** A sent-in transcript's text. */
  text: string | null;
}

export interface TranscriptPayload {
  title: string;
  start: string | null;
  text: string;
  /** Names as sent, for the page to show. */
  attendees: string[];
  people: { id: string; name: string }[];
  others: number;
  /** Where it came from, as sent ("Granola", "Zoom"). */
  from: string | null;
}

export interface DebriefReminder {
  title: string;
  dueOn: string;
}

/** One person in a draft. `action` is a person id, "new" to add them, or "skip". */
export interface DebriefPersonDraft {
  key: string;
  /** The name as said or written. */
  text: string;
  firstName: string;
  lastName: string | null;
  candidates: CaptureCandidate[];
  action: string;
  ambiguous: boolean;
  /** Log the touch with them (they were there). */
  wasThere: boolean;
  note: string | null;
  talkingPoints: string[];
  reminders: DebriefReminder[];
}

export interface DebriefDraft {
  mode: DebriefMode;
  source: 'ai' | 'rules';
  /** Why Claude wasn't used, when it was asked and failed. */
  aiNote?: string;
  /** How you were in touch; null logs no touch. */
  kind: TouchKind | null;
  day: string;
  /** The touch's one line. */
  summary: string | null;
  /** One note kept on the first person, mentioning the rest (the rules' reading). */
  sharedNote: string | null;
  people: DebriefPersonDraft[];
  meetingId: string | null;
}

export interface DebriefInput {
  mode: DebriefMode;
  text: string;
  /** People picked on the page, or the meeting's attendees. */
  personIds?: string[];
  meetingId?: string | null;
  title?: string | null;
  /** `YYYY-MM-DD` it happened; defaults to the meeting's day or today. */
  day?: string | null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

function localDay(iso: string | Date): string {
  return todayIn(undefined, new Date(iso));
}

// ─── Meetings and sent-in transcripts ─────────────────────────────────────────

/** A meeting or transcript to debrief, by its suggestion id. */
export function loadMeeting(db: Database, id: string): DebriefMeeting | null {
  const s = db.select().from(syncSuggestions).where(eq(syncSuggestions.id, id)).get();
  if (!s || (s.kind !== 'meeting' && s.kind !== 'transcript')) return null;
  const livePeople = (list: { id: string; name: string }[]) => {
    if (!list.length) return [];
    const live = new Set(
      db
        .select({ id: people.id })
        .from(people)
        .where(
          and(
            inArray(
              people.id,
              list.map((p) => p.id),
            ),
            isNull(people.deletedAt),
          ),
        )
        .all()
        .map((r) => r.id),
    );
    return list.filter((p) => live.has(p.id));
  };
  if (s.kind === 'meeting') {
    const p = s.payload as MeetingPayload;
    return {
      id: s.id,
      kind: 'meeting',
      status: s.status,
      title: p.title,
      start: p.start,
      end: p.end,
      location: p.location,
      touchKind: p.kind,
      people: livePeople(p.people ?? []),
      others: p.others ?? 0,
      touchId: s.touchId,
      text: null,
    };
  }
  const p = s.payload as TranscriptPayload;
  return {
    id: s.id,
    kind: 'transcript',
    status: s.status,
    title: p.title,
    start: p.start,
    end: null,
    location: null,
    touchKind: 'video',
    people: livePeople(p.people ?? []),
    others: p.others ?? 0,
    touchId: s.touchId,
    text: p.text,
  };
}

/**
 * Meetings that ended in the last few days and haven't been logged, and
 * transcripts waiting to be sorted, newest first. For Today's "How did it go?".
 */
export function meetingsToDebrief(db: Database, now = new Date(), days = 3): DebriefMeeting[] {
  const since = new Date(now.getTime() - days * 86_400_000);
  const rows = db
    .select({ id: syncSuggestions.id, kind: syncSuggestions.kind })
    .from(syncSuggestions)
    .where(
      and(
        eq(syncSuggestions.status, 'pending'),
        or(
          and(
            eq(syncSuggestions.kind, 'meeting'),
            gte(syncSuggestions.occurredAt, new Date(since.getTime() - 86_400_000)),
          ),
          eq(syncSuggestions.kind, 'transcript'),
        ),
      ),
    )
    .orderBy(desc(syncSuggestions.occurredAt), desc(syncSuggestions.createdAt))
    .limit(12)
    .all();
  return rows
    .map((r) => loadMeeting(db, r.id))
    .filter((m): m is DebriefMeeting => {
      if (!m) return false;
      if (m.kind === 'transcript') return true;
      return !!m.end && new Date(m.end) <= now && new Date(m.end) >= since;
    });
}

/**
 * Meetings that should get a "How did it go?" now: ended within the last 12
 * hours (so a first sync of old meetings doesn't send a flood), with people
 * here, not dismissed. Auto-logged ones count: the ping is for the note.
 */
export function meetingsToPing(
  db: Database,
  now = new Date(),
): { id: string; dedupeKey: string; title: string; body: string; url: string }[] {
  const windowMs = 12 * 3600_000;
  const rows = db
    .select()
    .from(syncSuggestions)
    .where(
      and(
        inArray(syncSuggestions.status, ['pending', 'accepted']),
        or(
          and(
            eq(syncSuggestions.kind, 'meeting'),
            // A meeting's start is at most a day before its end.
            gte(syncSuggestions.occurredAt, new Date(now.getTime() - windowMs - 86_400_000)),
          ),
          and(
            eq(syncSuggestions.kind, 'transcript'),
            gte(syncSuggestions.createdAt, new Date(now.getTime() - windowMs)),
          ),
        ),
      ),
    )
    .all();
  const out: { id: string; dedupeKey: string; title: string; body: string; url: string }[] = [];
  for (const s of rows) {
    if (s.kind === 'meeting') {
      const p = s.payload as MeetingPayload;
      const end = new Date(p.end);
      if (Number.isNaN(end.getTime()) || end > now || now.getTime() - end.getTime() > windowMs)
        continue;
      // Accepted by hand (not by auto-logging, which accepts as it syncs) needs no ping.
      if (
        s.status === 'accepted' &&
        s.resolvedAt &&
        s.resolvedAt.getTime() - s.createdAt.getTime() > 60_000
      )
        continue;
      const names = (p.people ?? []).map((x) => x.name.split(' ')[0] ?? x.name);
      out.push({
        id: s.id,
        dedupeKey: `meeting:${s.externalId}:${p.start}`,
        title: `How did it go with ${joinNames(names)}?`,
        body: `${p.title}. Tap to log it, or say how it went.`,
        url: `/debrief?meeting=${s.id}`,
      });
    } else if (s.status === 'pending' && now.getTime() - s.createdAt.getTime() <= windowMs) {
      const p = s.payload as TranscriptPayload;
      out.push({
        id: s.id,
        dedupeKey: `transcript:${s.externalId}`,
        title: 'Meeting notes to sort',
        body: `${p.title}. Tap to file them on each person’s page.`,
        url: `/debrief?meeting=${s.id}`,
      });
    }
  }
  return out;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'them';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

export interface TranscriptIn {
  title?: string | null;
  text: string;
  /** Your id for it, so sending it again updates instead of adding. */
  id?: string | null;
  start?: string | null;
  attendees?: ({ name?: string | null; email?: string | null } | string)[] | null;
  from?: string | null;
}

/**
 * Queue a transcript sent in from outside (POST /api/capture/transcript).
 * Attendees are matched by email, then by full name. Nothing is filed until
 * it's sorted on /debrief.
 */
export function queueTranscript(
  db: Database,
  input: TranscriptIn,
  now = new Date(),
): { id: string; people: { id: string; name: string }[]; updated: boolean } {
  const text = cleanTranscript(String(input.text ?? '')).slice(0, MAX_TRANSCRIPT_CHARS);
  if (!text) throw new InputError('Send the transcript or notes as “text”.');
  const title = (input.title ?? '').toString().trim().slice(0, 200) || 'Meeting notes';
  const startDate = input.start ? new Date(input.start) : null;
  const start = startDate && !Number.isNaN(startDate.getTime()) ? startDate.toISOString() : null;

  const attendees = (Array.isArray(input.attendees) ? input.attendees : [])
    .slice(0, 50)
    .map((a) => (typeof a === 'string' ? { name: a, email: null } : a))
    .filter((a) => a && (a.name || a.email));
  const found = new Map<string, { id: string; name: string }>();
  let others = 0;
  for (const a of attendees) {
    const person = matchAttendee(db, a.name ?? null, a.email ?? null);
    if (person) found.set(person.id, person);
    else others++;
  }
  // Speakers in the text who are here by full name count too.
  for (const sp of transcriptSpeakers(text)) {
    if (!sp.includes(' ')) continue;
    const person = matchAttendee(db, sp, null);
    if (person) found.set(person.id, person);
  }

  const externalId =
    (input.id ?? '').toString().trim().slice(0, 200) ||
    createHash('sha256')
      .update(`${title}\n${start ?? ''}\n${text.slice(0, 2000)}`)
      .digest('base64url')
      .slice(0, 32);
  const payload: TranscriptPayload = {
    title,
    start,
    text,
    attendees: attendees.map((a) => (a.name || a.email || '').toString().slice(0, 120)),
    people: [...found.values()],
    others,
    from: input.from ? String(input.from).slice(0, 60) : null,
  };
  const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('base64url');
  const existing = db
    .select()
    .from(syncSuggestions)
    .where(
      and(
        eq(syncSuggestions.source, TRANSCRIPT_SOURCE),
        eq(syncSuggestions.externalId, externalId),
      ),
    )
    .get();
  const personId = payload.people[0]?.id ?? null;
  if (existing) {
    if (existing.status === 'pending' || existing.fingerprint !== fingerprint) {
      db.update(syncSuggestions)
        .set({
          payload,
          fingerprint,
          personId,
          status: 'pending',
          resolvedAt: null,
          occurredAt: start ? new Date(start) : now,
          updatedAt: now,
        })
        .where(eq(syncSuggestions.id, existing.id))
        .run();
    }
    return { id: existing.id, people: payload.people, updated: true };
  }
  const id = db
    .insert(syncSuggestions)
    .values({
      kind: 'transcript',
      source: TRANSCRIPT_SOURCE,
      externalId,
      personId,
      payload,
      fingerprint,
      occurredAt: start ? new Date(start) : now,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: syncSuggestions.id })
    .get().id;
  return { id, people: payload.people, updated: false };
}

function matchAttendee(
  db: Database,
  name: string | null,
  email: string | null,
): { id: string; name: string } | null {
  const key = email ? normalizeContact('email', email) : null;
  if (key) {
    const row = db
      .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
      .from(contactMethods)
      .innerJoin(people, eq(people.id, contactMethods.personId))
      .where(
        and(
          eq(contactMethods.kind, 'email'),
          eq(contactMethods.normalized, key),
          isNull(people.deletedAt),
        ),
      )
      .get();
    if (row) return { id: row.id, name: fullName(row) };
  }
  const n = (name ?? '').trim();
  if (!n || !n.includes(' ')) return null;
  const { firstName, lastName } = splitName(n);
  const c = candidatesFor(db, firstName, lastName, null);
  return c.length === 1 ? { id: c[0]!.id, name: c[0]!.name } : null;
}

// ─── Drafting ─────────────────────────────────────────────────────────────────

function namesOf(db: Database, ids: string[]): { id: string; name: string }[] {
  if (!ids.length) return [];
  const rows = db
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
    })
    .from(people)
    .where(and(inArray(people.id, ids), isNull(people.deletedAt)))
    .all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => ({ id: r.id, name: fullName(r), firstName: r.firstName, nickname: r.nickname }));
}

interface Known {
  id: string;
  name: string;
  firstName?: string;
  nickname?: string | null;
}

/** Match a said name to a known attendee first, then to anyone here. */
function resolveName(
  db: Database,
  text: string,
  known: Known[],
  mode: DebriefMode,
  wasThere: boolean,
): Omit<DebriefPersonDraft, 'key' | 'wasThere' | 'note' | 'talkingPoints' | 'reminders'> {
  const { firstName, lastName } = splitName(text);
  const lower = text.toLowerCase();
  const k =
    known.find((p) => p.name.toLowerCase() === lower) ??
    (!lastName
      ? known.find(
          (p) =>
            (p.firstName ?? p.name.split(' ')[0])!.toLowerCase() === lower ||
            (p.nickname ?? '').toLowerCase() === lower,
        )
      : undefined);
  if (k) {
    return {
      text,
      firstName,
      lastName,
      candidates: [{ id: k.id, name: k.name, company: null }],
      action: k.id,
      ambiguous: false,
    };
  }
  const candidates = firstName ? candidatesFor(db, firstName, lastName, null) : [];
  const top = candidates[0];
  // Someone unknown who was only talked about, or a stranger in a transcript
  // (often you), is left out unless you say otherwise.
  const action = top ? top.id : wasThere && mode === 'voice' ? 'new' : 'skip';
  return { text, firstName, lastName, candidates, action, ambiguous: candidates.length > 1 };
}

/**
 * Read a debrief or transcript into a draft. `ai` is Claude's reading when
 * AI assist answered; without it the built-in rules read the text.
 */
export function draftDebrief(
  db: Database,
  input: DebriefInput,
  opts: { ai?: AiDebrief | null; aiNote?: string; today?: string; now?: Date } = {},
): DebriefDraft {
  const today = opts.today ?? todayIn();
  const meeting = input.meetingId ? loadMeeting(db, input.meetingId) : null;
  const text =
    input.mode === 'transcript'
      ? cleanTranscript(input.text ?? '').slice(0, MAX_TRANSCRIPT_CHARS)
      : (input.text ?? '').trim().slice(0, 20_000);
  const pickedIds = [
    ...new Set([...(meeting?.people.map((p) => p.id) ?? []), ...(input.personIds ?? [])]),
  ];
  const known: Known[] = namesOf(db, pickedIds);
  if (!text && !known.length) throw new InputError('Say or paste how it went first.');

  const meetingDay = meeting?.start ? localDay(meeting.start) : null;
  const day =
    input.day && parseDay(input.day) && input.day <= today ? input.day : (meetingDay ?? today);
  const title = (input.title ?? meeting?.title ?? '').trim() || null;
  let n = 0;
  const key = () => `p${n++}`;
  const out: DebriefPersonDraft[] = [];
  const taken = new Set<string>();
  const push = (d: Omit<DebriefPersonDraft, 'key'>) => {
    if (d.action !== 'new' && d.action !== 'skip') {
      if (taken.has(d.action)) {
        // The same person under two names: fold the second into the first.
        const first = out.find((p) => p.action === d.action)!;
        first.note = [first.note, d.note].filter(Boolean).join('\n\n') || null;
        first.talkingPoints = [...new Set([...first.talkingPoints, ...d.talkingPoints])];
        first.reminders = [...first.reminders, ...d.reminders];
        first.wasThere ||= d.wasThere;
        return;
      }
      taken.add(d.action);
    }
    out.push({ key: key(), ...d });
  };

  if (opts.ai) {
    const a = opts.ai;
    for (const p of a.people) {
      const r = resolveName(db, p.name, known, input.mode, p.wasThere);
      push({
        ...r,
        wasThere: p.wasThere,
        note: p.note,
        talkingPoints: p.talkingPoints,
        reminders: p.reminders,
      });
    }
    // Anyone known to be there whom Claude left out still gets the touch.
    for (const k of known) {
      if (!taken.has(k.id)) {
        push({
          ...resolveName(db, k.name, known, input.mode, true),
          wasThere: true,
          note: null,
          talkingPoints: [],
          reminders: [],
        });
      }
    }
    const kind =
      (a.kind as TouchKind | null) ?? meeting?.touchKind ?? (known.length ? 'meet' : null);
    return {
      mode: input.mode,
      source: 'ai',
      kind: kind && out.some((p) => p.wasThere) ? kind : null,
      day,
      summary: a.summary ?? title,
      sharedNote: null,
      people: out,
      meetingId: meeting?.id ?? null,
    };
  }

  // The rules: who (picked people, then names in the text), how, and one note.
  for (const k of known) {
    push({
      ...resolveName(db, k.name, known, input.mode, true),
      wasThere: true,
      note: null,
      talkingPoints: [],
      reminders: [],
    });
  }
  let kind: TouchKind | null = meeting?.touchKind ?? null;
  let followUp: { title: string | null; dueOn: string } | null = null;
  if (input.mode === 'voice' && text) {
    const parsed = parseCapture(text.slice(0, 600), today);
    kind = (parsed.kind as TouchKind | null) ?? kind;
    followUp = parsed.followUp;
    for (const nm of parsed.names) {
      push({
        ...resolveName(db, nm.text, known, input.mode, true),
        wasThere: true,
        note: null,
        talkingPoints: [],
        reminders: [],
      });
    }
    const mentioned = namesOf(db, parsed.mentionIds);
    for (const p of mentioned) {
      push({
        ...resolveName(db, p.name, [...known, p], input.mode, true),
        wasThere: true,
        note: null,
        talkingPoints: [],
        reminders: [],
      });
    }
  } else if (input.mode === 'transcript' && text) {
    for (const sp of transcriptSpeakers(text)) {
      push({
        ...resolveName(db, sp, known, input.mode, true),
        wasThere: true,
        note: null,
        talkingPoints: [],
        reminders: [],
      });
    }
    kind ??= 'video';
  }
  if (followUp) {
    const first = out.find((p) => p.action !== 'skip');
    if (first) {
      first.reminders.push({
        title: followUp.title ?? `Follow up with ${first.firstName}`,
        dueOn: followUp.dueOn,
      });
    }
  }
  const sharedNote = !text
    ? null
    : input.mode === 'transcript'
      ? `**${title ?? 'Meeting notes'}**\n\n${text}`
      : text;
  return {
    mode: input.mode,
    source: 'rules',
    aiNote: opts.aiNote,
    kind: kind && out.some((p) => p.wasThere) ? kind : known.length ? 'meet' : kind,
    day,
    summary: title ?? (input.mode === 'voice' && text ? clip(text.split('\n')[0]!, 120) : null),
    sharedNote,
    people: out,
    meetingId: meeting?.id ?? null,
  };
}

// ─── Saving ───────────────────────────────────────────────────────────────────

export interface DebriefSavePerson {
  /** A person id, "new" to add them, or "skip". */
  action: string;
  firstName?: string | null;
  lastName?: string | null;
  wasThere: boolean;
  note?: string | null;
  talkingPoints?: string[];
  reminders?: DebriefReminder[];
}

export interface DebriefSave {
  kind: TouchKind | null;
  day: string;
  summary?: string | null;
  sharedNote?: string | null;
  meetingId?: string | null;
  people: DebriefSavePerson[];
}

export interface DebriefResult {
  touchId: string | null;
  /** A touch made here (not one auto-logging made earlier). */
  touchCreated: boolean;
  noteIds: string[];
  talkingPointIds: string[];
  reminderIds: string[];
  created: string[];
  people: { id: string; name: string }[];
  /** The meeting or transcript this resolved, if it was waiting. */
  resolvedMeetingId: string | null;
}

/** Write a reviewed debrief: people, one touch, notes, talking points, reminders. */
export function saveDebrief(db: Database, input: DebriefSave, now = new Date()): DebriefResult {
  const today = todayIn(undefined, now);
  if (!parseDay(input.day)) throw new InputError('Pick the day it happened.');
  if (input.day > today) throw new InputError('That day is in the future. Add a reminder instead.');
  if (input.kind && !TOUCH_KINDS.includes(input.kind)) throw new InputError('Pick how you met.');
  const rows = (input.people ?? []).filter((p) => p && p.action !== 'skip');
  if (rows.length === 0) throw new InputError('Pick at least one person to file this under.');
  const latest = addDays(today, 730);
  for (const p of rows) {
    for (const r of p.reminders ?? []) {
      if (!parseDay(r.dueOn) || r.dueOn < today || r.dueOn > latest)
        throw new InputError(`Pick a day from today on for “${r.title}”.`);
    }
  }

  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const meeting = input.meetingId ? loadMeeting(t, input.meetingId) : null;
    const result: DebriefResult = {
      touchId: null,
      touchCreated: false,
      noteIds: [],
      talkingPointIds: [],
      reminderIds: [],
      created: [],
      people: [],
      resolvedMeetingId: null,
    };

    // Who: existing people (checked) and new ones.
    const resolved: { id: string; row: DebriefSavePerson }[] = [];
    for (const p of rows) {
      let id: string;
      if (p.action === 'new') {
        const first = (p.firstName ?? '').trim();
        if (!first) throw new InputError('A new person needs a first name.');
        id = createPerson(t, { firstName: first, lastName: p.lastName ?? null, source: 'debrief' });
        result.created.push(id);
      } else {
        const ok = t
          .select({ id: people.id })
          .from(people)
          .where(and(eq(people.id, p.action), isNull(people.deletedAt)))
          .get();
        if (!ok) throw new InputError('Someone in this debrief isn’t here any more. Pick again.');
        id = p.action;
      }
      if (resolved.some((r) => r.id === id)) {
        const r = resolved.find((x) => x.id === id)!;
        r.row = {
          ...r.row,
          wasThere: r.row.wasThere || p.wasThere,
          note: [r.row.note, p.note].filter((x) => x?.trim()).join('\n\n') || null,
          talkingPoints: [...(r.row.talkingPoints ?? []), ...(p.talkingPoints ?? [])],
          reminders: [...(r.row.reminders ?? []), ...(p.reminders ?? [])],
        };
        continue;
      }
      resolved.push({ id, row: p });
    }
    const named = namesOf(
      t,
      resolved.map((r) => r.id),
    );
    result.people = named.map((p) => ({ id: p.id, name: p.name }));
    const nameOf = new Map(named.map((p) => [p.id, p.name]));

    // The touch, once for everyone who was there.
    const there = resolved.filter((r) => r.row.wasThere).map((r) => r.id);
    const summary = (input.summary ?? '').trim() || null;
    if (meeting?.touchId && meeting.status === 'accepted') {
      result.touchId = meeting.touchId;
    } else if (input.kind && there.length) {
      const occurredAt =
        meeting?.start && localDay(meeting.start) === input.day
          ? new Date(meeting.start)
          : input.day === today
            ? now
            : new Date(startOfDay(input.day).getTime() + 12 * 3600_000);
      result.touchId = logTouch(t, {
        personIds: there,
        kind: input.kind,
        occurredAt: occurredAt > now ? now : occurredAt,
        body: summary,
      });
      result.touchCreated = true;
    }
    const inTouch = new Set(result.touchId ? there : []);

    // One shared note on the first person, mentioning the rest.
    const shared = (input.sharedNote ?? '').trim();
    if (shared) {
      const [first, ...rest] = resolved;
      const mentions = rest.map((r) => mentionToken(nameOf.get(r.id) ?? 'them', r.id));
      const body = mentions.length ? `${shared}\n\nWith ${mentions.join(', ')}` : shared;
      result.noteIds.push(
        createNote(t, {
          body,
          personId: first!.id,
          touchId: inTouch.has(first!.id) ? result.touchId : null,
        }),
      );
    }

    for (const { id, row } of resolved) {
      const note = (row.note ?? '').trim();
      if (note) {
        result.noteIds.push(
          createNote(t, {
            body: note,
            personId: id,
            touchId: inTouch.has(id) ? result.touchId : null,
          }),
        );
      }
      for (const tp of row.talkingPoints ?? []) {
        if (tp.trim()) result.talkingPointIds.push(addTalkingPoint(t, id, tp.trim().slice(0, 300)));
      }
      for (const r of row.reminders ?? []) {
        if (!r.title.trim()) continue;
        result.reminderIds.push(
          addReminder(t, { personId: id, title: r.title.trim().slice(0, 200), dueOn: r.dueOn }),
        );
      }
    }

    // The meeting or transcript is done.
    if (meeting && meeting.status === 'pending') {
      t.update(syncSuggestions)
        .set({ status: 'accepted', resolvedAt: now, touchId: result.touchId })
        .where(eq(syncSuggestions.id, meeting.id))
        .run();
      result.resolvedMeetingId = meeting.id;
    }
    if (
      result.noteIds.length +
        result.talkingPointIds.length +
        result.reminderIds.length +
        (result.touchCreated ? 1 : 0) ===
      0
    ) {
      throw new InputError('There’s nothing ticked to save.');
    }
    return result;
  });
}

/** Take a saved debrief back: everything it wrote, and the meeting goes back to waiting. */
export function undoDebrief(db: Database, r: DebriefResult): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    if (r.touchCreated && r.touchId) deleteTouch(t, r.touchId);
    if (r.noteIds.length)
      t.update(notes).set({ deletedAt: new Date() }).where(inArray(notes.id, r.noteIds)).run();
    if (r.talkingPointIds.length)
      t.delete(talkingPoints).where(inArray(talkingPoints.id, r.talkingPointIds)).run();
    for (const id of r.reminderIds) deleteReminder(t, id);
    if (r.created.length) t.delete(people).where(inArray(people.id, r.created)).run();
    if (r.resolvedMeetingId) {
      t.update(syncSuggestions)
        .set({ status: 'pending', resolvedAt: null, touchId: null })
        .where(eq(syncSuggestions.id, r.resolvedMeetingId))
        .run();
    }
  });
}

/** The one-tap answer to "How did it go?": log the meeting with everyone, no note. */
export function logMeetingNow(db: Database, meetingId: string, now = new Date()): DebriefResult {
  const m = loadMeeting(db, meetingId);
  if (!m) throw new InputError('That meeting is gone.');
  if (m.status !== 'pending') throw new InputError('That meeting is already logged.');
  if (!m.people.length) throw new InputError('Nobody from that meeting is here any more.');
  return saveDebrief(
    db,
    {
      kind: m.touchKind,
      day: m.start ? localDay(m.start) : todayIn(undefined, now),
      summary: m.title,
      meetingId: m.id,
      people: m.people.map((p) => ({ action: p.id, wasThere: true })),
    },
    now,
  );
}

/** Saying a meeting didn't happen, or a transcript isn't worth keeping. */
export function dismissMeeting(db: Database, meetingId: string, now = new Date()): boolean {
  const res = db
    .update(syncSuggestions)
    .set({ status: 'dismissed', resolvedAt: now })
    .where(and(eq(syncSuggestions.id, meetingId), eq(syncSuggestions.status, 'pending')))
    .run();
  return res.changes > 0;
}
