/**
 * The job-change radar. Emails (a new signature, or a new work address) and
 * LinkedIn re-exports can show that someone moved on. Each finding becomes a
 * `job_change` suggestion on /suggestions ("Sarah moved to Figma"); nothing
 * about the person changes until it's accepted. Accepting ends their current
 * job, adds the new one, optionally adds the new address, and puts
 * "congratulate them" on their talk-about-next-time list.
 */
import {
  and,
  companies,
  contactMethods,
  eq,
  isNull,
  like,
  people,
  positions,
  syncSuggestions,
  talkingPoints,
  type Database,
} from '@crm/db';
import { normalizeCompany, normalizeContact, sameCompany } from '@crm/core';
import { addContact, addPosition, addTalkingPoint, InputError } from './mutations';
import { hash, upsertSuggestion } from './sync';

export const RADAR_SOURCE = 'job-radar';

export interface JobChangePayload {
  company: string;
  title: string | null;
  previousCompany: string | null;
  previousTitle: string | null;
  /** Where it was spotted. */
  via: 'email' | 'linkedin';
  /** What to show as proof: a signature line, "Wrote from sarah@figma.com"… */
  evidence: string;
  /** ISO: when the email was sent or the file imported. */
  seenAt: string;
  /** A new address to add to them when accepted. */
  email?: string | null;
}

export interface Finding {
  company: string;
  title?: string | null;
  via: JobChangePayload['via'];
  evidence: string;
  seenAt: Date;
  email?: string | null;
}

const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

function jobsOf(db: Database, personId: string) {
  return db
    .select({
      id: positions.id,
      company: companies.name,
      title: positions.title,
      endedOn: positions.endedOn,
      createdAt: positions.createdAt,
    })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(eq(positions.personId, personId))
    .all();
}

function pendingFor(db: Database, personId: string) {
  return db
    .select()
    .from(syncSuggestions)
    .where(
      and(
        eq(syncSuggestions.source, RADAR_SOURCE),
        eq(syncSuggestions.status, 'pending'),
        like(syncSuggestions.externalId, `${personId}:%`),
      ),
    )
    .all();
}

/**
 * Weigh one finding about a person. Suggests a job change when the company
 * is new for them, and the CRM didn't learn their current job after the
 * finding was made (an old email can't overrule what you typed last week).
 * A finding that confirms their current job clears older pending guesses.
 * Returns true when a suggestion was added or changed.
 */
export function considerJobChange(db: Database, personId: string, f: Finding): boolean {
  const company = clean(f.company);
  if (!company || !normalizeCompany(company)) return false;
  const person = db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.id, personId), isNull(people.deletedAt)))
    .get();
  if (!person) return false;

  const jobs = jobsOf(db, personId);
  const current = jobs.filter((j) => !j.endedOn);
  const pending = pendingFor(db, personId);
  const dropOlder = () => {
    for (const s of pending) {
      const p = s.payload as JobChangePayload;
      if (new Date(p.seenAt) <= f.seenAt)
        db.delete(syncSuggestions).where(eq(syncSuggestions.id, s.id)).run();
    }
  };

  if (current.some((j) => sameCompany(j.company, company))) {
    dropOlder(); // still there: an older "they moved" guess was wrong
    return false;
  }
  if (jobs.some((j) => j.endedOn && sameCompany(j.company, company))) return false;
  if (current.some((j) => j.createdAt.getTime() > f.seenAt.getTime())) return false;
  // A newer finding about a different company already waits for review.
  if (
    pending.some((s) => {
      const p = s.payload as JobChangePayload;
      return new Date(p.seenAt) > f.seenAt && !sameCompany(p.company, company);
    })
  )
    return false;

  const latest = current.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const payload: JobChangePayload = {
    company,
    title: clean(f.title),
    previousCompany: latest?.company ?? null,
    previousTitle: latest?.title ?? null,
    via: f.via,
    evidence: f.evidence.slice(0, 300),
    seenAt: f.seenAt.toISOString(),
    email: clean(f.email),
  };
  const externalId = `${personId}:${normalizeCompany(company).replace(/\s+/g, '')}`;
  // Only the newest guess about someone waits for review.
  for (const s of pending)
    if (s.externalId !== externalId)
      db.delete(syncSuggestions).where(eq(syncSuggestions.id, s.id)).run();
  return upsertSuggestion(db, {
    kind: 'job_change',
    source: RADAR_SOURCE,
    externalId,
    personId,
    payload,
    fingerprint: hash([company, payload.title, payload.email]),
    occurredAt: f.seenAt,
  });
}

/** What accepting changed, so Undo can put it back. */
export interface AppliedJobChange {
  personId: string;
  endedIds: string[];
  positionId: string | null;
  retitled: { id: string; title: string | null } | null;
  contactId: string | null;
  talkingPointId: string | null;
}

const monthOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? null
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Move them to the new job. Runs inside `acceptSuggestion`'s transaction. */
export function applyJobChange(
  db: Database,
  personId: string,
  p: JobChangePayload,
  opts: { congrats?: boolean } = {},
): AppliedJobChange {
  const out: AppliedJobChange = {
    personId,
    endedIds: [],
    positionId: null,
    retitled: null,
    contactId: null,
    talkingPointId: null,
  };
  const live = db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.id, personId), isNull(people.deletedAt)))
    .get();
  if (!live) throw new InputError('That person is in the trash.');

  const month = monthOf(p.seenAt);
  const current = jobsOf(db, personId).filter((j) => !j.endedOn);
  const same = current.find((j) => sameCompany(j.company, p.company));
  if (same) {
    if (p.title && p.title !== same.title) {
      out.retitled = { id: same.id, title: same.title };
      db.update(positions).set({ title: p.title }).where(eq(positions.id, same.id)).run();
    }
  } else {
    for (const j of current) {
      db.update(positions)
        .set({ endedOn: month ?? new Date().toISOString().slice(0, 7) })
        .where(eq(positions.id, j.id))
        .run();
      out.endedIds.push(j.id);
    }
    out.positionId = addPosition(db, personId, {
      company: p.company,
      title: p.title,
      startedOn: month,
    });
  }

  if (p.email) {
    const key = normalizeContact('email', p.email);
    const has = db
      .select({ id: contactMethods.id })
      .from(contactMethods)
      .where(
        and(
          eq(contactMethods.personId, personId),
          eq(contactMethods.kind, 'email'),
          eq(contactMethods.normalized, key ?? ''),
        ),
      )
      .get();
    if (!has)
      out.contactId = addContact(db, personId, { kind: 'email', value: p.email, label: 'work' });
  }

  if (opts.congrats !== false) {
    const body = same
      ? `Congratulate them on the new role${p.title ? ` (${p.title})` : ''}`
      : `Congratulate them on the new job at ${p.company}`;
    out.talkingPointId = addTalkingPoint(db, personId, body);
  }
  return out;
}

/** Put things back the way they were before `applyJobChange`. */
export function undoJobChange(db: Database, a: AppliedJobChange): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    if (a.positionId) t.delete(positions).where(eq(positions.id, a.positionId)).run();
    for (const id of a.endedIds)
      t.update(positions).set({ endedOn: null }).where(eq(positions.id, id)).run();
    if (a.retitled)
      t.update(positions)
        .set({ title: a.retitled.title })
        .where(eq(positions.id, a.retitled.id))
        .run();
    if (a.contactId) t.delete(contactMethods).where(eq(contactMethods.id, a.contactId)).run();
    if (a.talkingPointId)
      t.delete(talkingPoints).where(eq(talkingPoints.id, a.talkingPointId)).run();
  });
}

/** The pending job change for one person, for the banner on their page. */
export function pendingJobChange(
  db: Database,
  personId: string,
): { id: string; payload: JobChangePayload } | null {
  const s = pendingFor(db, personId)[0];
  return s ? { id: s.id, payload: s.payload as JobChangePayload } : null;
}

/**
 * After a LinkedIn import: anyone matched to a person here whose LinkedIn
 * company differs from their current job. Returns how many were suggested.
 */
export function radarFromImport(
  db: Database,
  items: { personId: string; company: string | null; title: string | null }[],
  now = new Date(),
): number {
  let n = 0;
  for (const it of items) {
    if (!it.company) continue;
    if (
      considerJobChange(db, it.personId, {
        company: it.company,
        title: it.title,
        via: 'linkedin',
        evidence: `LinkedIn: ${it.title ? `${it.title} at ` : ''}${it.company}`,
        seenAt: now,
      })
    )
      n++;
  }
  return n;
}
