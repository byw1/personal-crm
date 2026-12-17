/**
 * Quick capture, server side: match the names in a parsed line to people
 * (or plan to add them), then save it as a touch or a note plus a reminder.
 * Takes a `Database` so tests run it in memory.
 */
import {
  and,
  companies,
  desc,
  eq,
  inArray,
  isNull,
  people,
  positions,
  sql,
  type Database,
} from '@crm/db';
import { fullName, mentionToken, type ParsedCapture } from '@crm/core/shared';
import {
  addPosition,
  addReminder,
  createNote,
  createPerson,
  InputError,
  logTouch,
  type TouchKind,
} from './mutations';

export interface CaptureCandidate {
  id: string;
  name: string;
  company: string | null;
}

export interface ResolvedName {
  text: string;
  firstName: string;
  lastName: string | null;
  /** Possible matches, best first. Empty: they'd be added. */
  candidates: CaptureCandidate[];
  /** The best guess, or null to add someone new. */
  pick: string | null;
  /** True when more than one person fits and the guess could be wrong. */
  ambiguous: boolean;
}

export interface CapturePreview {
  parsed: ParsedCapture;
  names: ResolvedName[];
  mentioned: CaptureCandidate[];
}

export function candidatesFor(
  db: Database,
  firstName: string,
  lastName: string | null,
  company: string | null,
): CaptureCandidate[] {
  const rows = db
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
      lastTouchAt: people.lastTouchAt,
    })
    .from(people)
    .where(
      and(
        isNull(people.deletedAt),
        sql`(${people.firstName} = ${firstName} collate nocase or ${people.nickname} = ${firstName} collate nocase)`,
        lastName
          ? sql`(${people.lastName} = ${lastName} collate nocase or ${people.lastName} like ${lastName + '%'})`
          : undefined,
      ),
    )
    .orderBy(desc(people.lastTouchAt))
    .limit(10)
    .all();
  if (rows.length === 0) return [];
  const jobs = db
    .select({ personId: positions.personId, company: companies.name, endedOn: positions.endedOn })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(
      inArray(
        positions.personId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(sql`${positions.endedOn} is not null`)
    .all();
  const current = new Map<string, string>();
  const worksAt = new Set<string>();
  for (const j of jobs) {
    if (!current.has(j.personId)) current.set(j.personId, j.company);
    if (company && j.company.toLowerCase() === company.toLowerCase()) worksAt.add(j.personId);
  }
  const out = rows.map((r) => ({
    id: r.id,
    name: fullName(r),
    company: current.get(r.id) ?? null,
  }));
  // Someone at the named company first; otherwise most recently in touch.
  return out.sort((a, b) => Number(worksAt.has(b.id)) - Number(worksAt.has(a.id)));
}

export function resolveCapture(db: Database, parsed: ParsedCapture): CapturePreview {
  const names = parsed.names.map((n): ResolvedName => {
    const candidates = candidatesFor(db, n.firstName, n.lastName, parsed.company);
    const top = candidates[0];
    const atCompany =
      !!parsed.company && top?.company?.toLowerCase() === parsed.company.toLowerCase();
    const secondAtCompany =
      !!parsed.company && candidates[1]?.company?.toLowerCase() === parsed.company.toLowerCase();
    // With a company named, a different-company match is likely someone else.
    const pick = !top ? null : parsed.company && !atCompany && top.company ? null : top.id;
    return {
      ...n,
      candidates,
      pick,
      ambiguous: candidates.length > 1 && !(atCompany && !secondAtCompany),
    };
  });
  const mentioned = parsed.mentionIds.length
    ? db
        .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
        .from(people)
        .where(inArray(people.id, parsed.mentionIds))
        .all()
        .map((r) => ({ id: r.id, name: fullName(r), company: null }))
    : [];
  return { parsed, names, mentioned };
}

export type CapturePerson = { id: string } | { firstName: string; lastName: string | null };

export interface CaptureResult {
  personIds: string[];
  created: string[];
  touchId: string | null;
  noteId: string | null;
  reminderId: string | null;
}

/**
 * Save a capture: add anyone new (at the named company), then log a touch
 * if the line says how you were in touch, or else keep it as a note, and
 * add the follow-up reminder.
 */
export function commitCapture(
  db: Database,
  input: {
    text: string;
    kind: ParsedCapture['kind'];
    company: string | null;
    followUp: ParsedCapture['followUp'];
    people: CapturePerson[];
  },
): CaptureResult {
  const text = input.text.trim();
  if (!text) throw new InputError('Type what happened first.');
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const created: string[] = [];
    const ids: string[] = [];
    for (const p of input.people) {
      if ('id' in p) {
        if (!ids.includes(p.id)) ids.push(p.id);
        continue;
      }
      const id = createPerson(t, {
        firstName: p.firstName,
        lastName: p.lastName,
        source: 'capture',
      });
      if (input.company) addPosition(t, id, { company: input.company });
      created.push(id);
      ids.push(id);
    }
    if (ids.length === 0) {
      throw new InputError('Say who it was with: “Coffee with Sarah”, or @ someone.');
    }

    let touchId: string | null = null;
    let noteId: string | null = null;
    if (input.kind) {
      touchId = logTouch(t, { personIds: ids, kind: input.kind as TouchKind, body: text });
    } else {
      const others = ids.slice(1).map((id) => {
        const p = t.select().from(people).where(eq(people.id, id)).get()!;
        return mentionToken(fullName(p), id);
      });
      // The note lives on the first person and mentions the rest, so it shows on every timeline.
      const body =
        others.length && !others.every((tok) => text.includes(tok))
          ? `${text}\n\nWith ${others.join(', ')}`
          : text;
      noteId = createNote(t, { body, personId: ids[0] });
    }

    let reminderId: string | null = null;
    if (input.followUp) {
      const names = ids.map((id) => {
        const p = t.select().from(people).where(eq(people.id, id)).get()!;
        return p.nickname || p.firstName;
      });
      reminderId = addReminder(t, {
        personId: ids[0],
        title: input.followUp.title ?? `Follow up with ${names.join(' and ')}`,
        dueOn: input.followUp.dueOn,
      });
    }
    return { personIds: ids, created, touchId, noteId, reminderId };
  });
}
