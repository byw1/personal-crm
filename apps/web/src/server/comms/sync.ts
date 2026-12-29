/**
 * Two-way sync with Comms (the shared iMessage inbox). The CRM is installed in
 * Comms as a remote app; these are the hooks Comms calls. Every function
 * takes the database so tests can use an in-memory one.
 *
 * - Comms → CRM: when a conversation closes, Comms calls `upsertCommsContact`
 *   (find or add the person, link their Comms contact) then
 *   `logCommsConversation` (a `text` touch with what was said).
 * - CRM → Comms: every 15 minutes Comms calls `pullCommsContacts` for people
 *   changed here and updates the names and companies of the matching Comms
 *   contacts. Only people already linked to Comms are sent.
 * - In a Comms conversation, the sidebar shows this CRM's card for the
 *   person (`lookupForComms`): circle, last touch, what's due, talking points.
 *
 * Private people have no card and their changes aren't sent. Conversations
 * Comms sends in are still logged on them.
 */
import {
  and,
  asc,
  circles,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  companies,
  contactMethods,
  externalLinks,
  people,
  positions,
  talkingPoints,
  type Database,
} from '@crm/db';
import {
  effectiveCadence,
  fullName,
  normalizeContact,
  phoneKey,
  timeAgo,
  touchHealth,
} from '@crm/core';
import * as m from '../model/mutations';
import { isVisiblePerson, visiblePerson } from '../platform/private';
import type {
  CommsAppSettings,
  CommsSubject,
  ConversationLog,
  CrmContact,
  LookupResult,
} from './protocol';

/** `external_links.source` for a Comms contact (external id = Comms contact id). */
export const COMMS_CONTACT_SOURCE = 'comms';
/** `external_links.source` for a logged conversation, so a retry never logs twice. */
export const COMMS_LOG_SOURCE = 'comms.log';
/** People added from Comms get this tag and `source`. */
export const COMMS_TAG = 'Comms';
export const COMMS_PERSON_SOURCE = 'comms';

const PULL_PAGE = 100;
const MAX_LOGGED_MESSAGES = 30;
const MAX_MESSAGE_CHARS = 400;

export class CommsError extends Error {}

const personUrl = (base: string, id: string) => `${base.replace(/\/+$/, '')}/people/${id}`;

// ─── Finding people ───────────────────────────────────────────────────────────

/** A live (not trashed) person's id, or null. */
function livePerson(db: Database, id: string | null | undefined): string | null {
  if (!id) return null;
  const row = db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.id, id), isNull(people.deletedAt)))
    .get();
  return row?.id ?? null;
}

/**
 * The person a Comms contact is: by an existing link first, then by email,
 * then by phone (last 10 digits). Trashed people don't count.
 */
export function findPersonForSubject(db: Database, subject: CommsSubject): string | null {
  if (subject.contactId) {
    const link = db
      .select({ personId: externalLinks.personId })
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.source, COMMS_CONTACT_SOURCE),
          eq(externalLinks.externalId, subject.contactId),
        ),
      )
      .get();
    const linked = livePerson(db, link?.personId);
    if (linked) return linked;
  }

  const emails = (subject.emails ?? [])
    .map((e) => normalizeContact('email', e))
    .filter((e): e is string => Boolean(e));
  if (emails.length) {
    const row = db
      .select({ personId: contactMethods.personId })
      .from(contactMethods)
      .innerJoin(people, eq(people.id, contactMethods.personId))
      .where(
        and(
          eq(contactMethods.kind, 'email'),
          inArray(contactMethods.normalized, emails),
          isNull(people.deletedAt),
        ),
      )
      .orderBy(asc(people.archivedAt), asc(people.createdAt))
      .get();
    if (row) return row.personId;
  }

  const keys = new Set(
    (subject.phones ?? []).map((p) => phoneKey(p)).filter((k): k is string => Boolean(k)),
  );
  if (keys.size) {
    // Phones are stored as typed, so compare on the last 10 digits in code.
    // Only rows whose digits end the same way are read.
    const tails = [...keys].map((k) => k.slice(-4));
    const rows = db
      .select({ personId: contactMethods.personId, value: contactMethods.value })
      .from(contactMethods)
      .innerJoin(people, eq(people.id, contactMethods.personId))
      .where(
        and(
          eq(contactMethods.kind, 'phone'),
          isNull(people.deletedAt),
          inArray(sql`substr("contact_methods"."normalized", -4)`, tails),
        ),
      )
      .orderBy(asc(people.archivedAt), asc(people.createdAt))
      .all();
    const hit = rows.find((r) => {
      const k = phoneKey(r.value);
      return k !== null && keys.has(k);
    });
    if (hit) return hit.personId;
  }
  return null;
}

function linkCommsContact(db: Database, contactId: string, personId: string): void {
  db.insert(externalLinks)
    .values({ source: COMMS_CONTACT_SOURCE, externalId: contactId, personId })
    .onConflictDoUpdate({
      target: [externalLinks.source, externalLinks.externalId],
      set: { personId, updatedAt: new Date() },
    })
    .run();
}

/** "Sarah Lindqvist" → first and last; a bare number or address stays as the first name. */
export function splitName(
  name: string | null | undefined,
  fallback: string,
): { firstName: string; lastName: string | null } {
  const n = (name ?? '').trim().replace(/\s+/g, ' ');
  if (!n) return { firstName: fallback, lastName: null };
  const parts = n.split(' ');
  if (parts.length === 1) return { firstName: parts[0]!, lastName: null };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1]! };
}

/** Emails and phones Comms knows that the person lacks (additions only, never overwrites). */
function addMissingDetails(db: Database, personId: string, subject: CommsSubject): void {
  const have = db
    .select({
      kind: contactMethods.kind,
      value: contactMethods.value,
      n: contactMethods.normalized,
    })
    .from(contactMethods)
    .where(eq(contactMethods.personId, personId))
    .all();
  const emails = new Set(have.filter((h) => h.kind === 'email').map((h) => h.n));
  const phones = new Set(
    have.filter((h) => h.kind === 'phone').map((h) => phoneKey(h.value) ?? h.value),
  );
  for (const e of subject.emails ?? []) {
    const n = normalizeContact('email', e);
    if (!n || emails.has(n)) continue;
    try {
      m.addContact(db, personId, { kind: 'email', value: e, isPrimary: emails.size === 0 });
      emails.add(n);
    } catch (err) {
      if (!(err instanceof m.InputError)) throw err; // not an email address: skip it
    }
  }
  for (const p of subject.phones ?? []) {
    const k = phoneKey(p);
    if (!k || phones.has(k)) continue;
    m.addContact(db, personId, { kind: 'phone', value: p, isPrimary: phones.size === 0 });
    phones.add(k);
  }
}

// ─── Comms → CRM ──────────────────────────────────────────────────────────────

/**
 * Find the person (or add them, unless the Comms setting says not to), link
 * their Comms contact and fill in emails and phones they're missing.
 */
export function upsertCommsContact(
  db: Database,
  subject: CommsSubject,
  settings: CommsAppSettings,
  baseUrl: string,
): { externalId: string; url: string; created: boolean } {
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    let personId = findPersonForSubject(t, subject);
    let created = false;
    if (!personId) {
      if (settings.createPeople === false) {
        throw new CommsError(
          'This person isn’t in your CRM, and adding new people from Comms is turned off in this app’s settings.',
        );
      }
      const fallback = subject.phones?.[0] ?? subject.emails?.[0] ?? 'Someone from Comms';
      const { firstName, lastName } = splitName(subject.name, fallback);
      personId = m.createPerson(t, {
        firstName,
        lastName,
        company: subject.company,
        source: COMMS_PERSON_SOURCE,
      });
      m.addPersonTags(t, [personId], [COMMS_TAG]);
      created = true;
    }
    addMissingDetails(t, personId, subject);
    if (subject.contactId) linkCommsContact(t, subject.contactId, personId);
    return { externalId: personId, url: personUrl(baseUrl, personId), created };
  });
}

/** The markdown body of a logged conversation: a link back, then who said what. */
export function conversationBody(log: ConversationLog): string {
  const said = log.messages.filter((x) => x.direction !== 'note' && x.text?.trim());
  const label = log.number ? `#${log.number}` : 'conversation';
  const head = log.url ? `[Comms ${label}](${log.url})` : `Comms ${label}`;
  const count = `${said.length} message${said.length === 1 ? '' : 's'}`;
  const subject = log.subject?.trim() ? ` · ${log.subject.trim()}` : '';
  const shown = said.slice(-MAX_LOGGED_MESSAGES);
  const lines = shown.map((x) => {
    const who = x.direction === 'inbound' ? 'Them' : x.author?.trim() || 'You';
    let text = x.text.trim().replace(/\s+/g, ' ');
    if (text.length > MAX_MESSAGE_CHARS) text = `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…`;
    return `- **${who}:** ${text}`;
  });
  const skipped = said.length - shown.length;
  return [
    `${head} · ${count}${subject}`,
    '',
    ...(skipped > 0 ? [`- … ${skipped} earlier`] : []),
    ...lines,
  ]
    .join('\n')
    .trim();
}

/**
 * Log a Comms conversation as a `text` touch on the person. The same stretch
 * of conversation is only ever logged once, so Comms can retry safely.
 */
export function logCommsConversation(
  db: Database,
  personId: string,
  log: ConversationLog,
  settings: CommsAppSettings,
  now = new Date(),
): { touchId: string | null; skipped?: 'off' | 'empty' | 'already' | 'gone' } {
  if (settings.logConversations === 'off') return { touchId: null, skipped: 'off' };
  const said = (log.messages ?? []).filter((x) => x.direction !== 'note' && x.text?.trim());
  if (!said.length) return { touchId: null, skipped: 'empty' };
  if (!livePerson(db, personId)) return { touchId: null, skipped: 'gone' };

  const last = said[said.length - 1]!;
  const key = `${log.conversationId}@${last.at}`;
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const seen = t
      .select({ id: externalLinks.id })
      .from(externalLinks)
      .where(and(eq(externalLinks.source, COMMS_LOG_SOURCE), eq(externalLinks.externalId, key)))
      .get();
    if (seen) return { touchId: null, skipped: 'already' as const };

    let at = new Date(last.at);
    if (Number.isNaN(at.getTime()) || at > now) at = now;
    const touchId = m.logTouch(t, {
      personIds: [personId],
      kind: 'text',
      occurredAt: at,
      body: conversationBody(log),
    });
    t.insert(externalLinks)
      .values({ source: COMMS_LOG_SOURCE, externalId: key, personId, fingerprint: touchId })
      .run();
    return { touchId };
  });
}

// ─── CRM → Comms ──────────────────────────────────────────────────────────────

/** Cursor: `<changed ms>:<person id>` of the last person sent. */
function parseCursor(cursor: string | null, now: Date): { ms: number; id: string } {
  const [ms, id] = (cursor ?? '').split(':');
  const n = Number(ms);
  // The first run looks back one day: it's for edits, not an import.
  if (!cursor || !Number.isFinite(n)) return { ms: now.getTime() - 864e5, id: '' };
  return { ms: n, id: id ?? '' };
}

/**
 * People linked to Comms whose name or job changed since the cursor, oldest
 * change first. Comms updates the matching contacts' names and companies.
 */
export function pullCommsContacts(
  db: Database,
  cursor: string | null,
  settings: CommsAppSettings,
  baseUrl: string,
  now = new Date(),
): { contacts: CrmContact[]; cursor: string | null; hasMore: boolean } {
  if (settings.pullContacts === false) return { contacts: [], cursor, hasMore: false };
  const from = parseCursor(cursor, now);

  // A person counts as changed when their row or one of their jobs changed.
  // Raw table names on purpose: Drizzle leaves columns unqualified in a
  // one-table select, which would make the subqueries ambiguous.
  const changed = sql<number>`max("people"."updated_at", coalesce((select max(p2."updated_at")
    from "positions" p2 where p2."person_id" = "people"."id"), 0))`;
  const rows = db
    .select({ id: people.id, changed })
    .from(people)
    .where(
      and(
        isNull(people.deletedAt),
        visiblePerson,
        sql`exists (select 1 from "external_links" xl where xl."person_id" = "people"."id"
          and xl."source" = ${COMMS_CONTACT_SOURCE})`,
        sql`(${changed}, "people"."id") > (${from.ms}, ${from.id})`,
      ),
    )
    .orderBy(asc(changed), asc(people.id))
    .limit(PULL_PAGE + 1)
    .all();

  const hasMore = rows.length > PULL_PAGE;
  const page = rows.slice(0, PULL_PAGE);
  if (!page.length) return { contacts: [], cursor: cursor ?? `${from.ms}:`, hasMore: false };

  const ids = page.map((r) => r.id);
  const persons = new Map(
    db
      .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
      .from(people)
      .where(inArray(people.id, ids))
      .all()
      .map((p) => [p.id, p]),
  );
  const methods = db
    .select({
      personId: contactMethods.personId,
      kind: contactMethods.kind,
      value: contactMethods.value,
    })
    .from(contactMethods)
    .where(
      and(inArray(contactMethods.personId, ids), inArray(contactMethods.kind, ['email', 'phone'])),
    )
    .all();
  const jobs = currentCompanies(db, ids);

  const contacts: CrmContact[] = page.map((r) => {
    const p = persons.get(r.id)!;
    return {
      externalId: r.id,
      url: personUrl(baseUrl, r.id),
      name: fullName(p),
      company: jobs.get(r.id) ?? null,
      emails: methods
        .filter((x) => x.personId === r.id && x.kind === 'email')
        .map((x) => x.value.toLowerCase()),
      phones: methods.filter((x) => x.personId === r.id && x.kind === 'phone').map((x) => x.value),
      updatedAt: new Date(Number(r.changed)).toISOString(),
    };
  });
  const lastRow = page[page.length - 1]!;
  return { contacts, cursor: `${Number(lastRow.changed)}:${lastRow.id}`, hasMore };
}

/** Each person's current company (the latest job without an end). */
function currentCompanies(db: Database, ids: string[]): Map<string, string> {
  const rows = db
    .select({ personId: positions.personId, name: companies.name })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(and(inArray(positions.personId, ids), isNull(positions.endedOn)))
    .orderBy(desc(positions.startedOn), desc(positions.createdAt))
    .all();
  const out = new Map<string, string>();
  for (const r of rows) if (!out.has(r.personId)) out.set(r.personId, r.name);
  return out;
}

// ─── The card in the Comms sidebar ───────────────────────────────────────────

export function lookupForComms(
  db: Database,
  subject: CommsSubject,
  settings: CommsAppSettings,
  baseUrl: string,
  now = new Date(),
): LookupResult {
  if (settings.showCard === false) return { cards: [] };
  const id = findPersonForSubject(db, subject);
  // Comms can be a shared inbox, so a private person has no card there.
  if (!id || !isVisiblePerson(db, id)) return { cards: [] };
  const row = db
    .select({ person: people, circle: circles })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(eq(people.id, id))
    .get();
  if (!row) return { cards: [] };
  const p = row.person;
  const name = fullName(p);
  const company = currentCompanies(db, [id]).get(id);
  const cadence = effectiveCadence(p.cadenceDays, row.circle?.cadenceDays);
  const { health, dueInDays } = touchHealth(p.lastTouchAt, cadence, now, p.snoozedUntil);
  const points = db
    .select({ body: talkingPoints.body })
    .from(talkingPoints)
    .where(and(eq(talkingPoints.personId, id), isNull(talkingPoints.doneAt)))
    .orderBy(asc(talkingPoints.createdAt))
    .limit(5)
    .all();

  const lastTouch = p.lastTouchAt ? timeAgo(p.lastTouchAt, now) : 'Never';
  const due =
    health === 'none'
      ? null
      : health === 'due'
        ? dueInDays && dueInDays < 0
          ? `Overdue by ${-dueInDays} day${dueInDays === -1 ? '' : 's'}`
          : 'Due now'
        : `In ${dueInDays} day${dueInDays === 1 ? '' : 's'}`;

  const fields = [
    row.circle ? { label: 'Circle', value: row.circle.name } : null,
    { label: 'Last in touch', value: lastTouch },
    due ? { label: 'Next check-in', value: due } : null,
    company ? { label: 'Company', value: company } : null,
    p.city ? { label: 'City', value: p.city } : null,
    p.howWeMet ? { label: 'How you met', value: p.howWeMet } : null,
  ].filter((f): f is { label: string; value: string } => f !== null);

  const badge =
    health === 'due'
      ? { label: 'Check-in due', tone: 'warning' as const }
      : p.starred
        ? { label: 'Starred', tone: 'info' as const }
        : row.circle
          ? { label: row.circle.name, tone: 'neutral' as const }
          : undefined;

  const summaryParts = [
    `${name} is in your personal CRM${row.circle ? ` (${row.circle.name} circle)` : ''}.`,
    `Last in touch: ${lastTouch.toLowerCase()}.`,
    p.summary?.trim() ? p.summary.trim() : null,
    points.length ? `To bring up: ${points.map((x) => x.body).join('; ')}.` : null,
  ].filter(Boolean);

  return {
    cards: [
      {
        title: name,
        subtitle: p.summary?.trim() || undefined,
        url: personUrl(baseUrl, id),
        badge,
        fields,
        ...(points.length
          ? { itemsTitle: 'Talk about next time', items: points.map((x) => ({ title: x.body })) }
          : {}),
      },
    ],
    summary: summaryParts.join(' '),
  };
}

// ─── Status for the settings page ────────────────────────────────────────────

export function commsCounts(db: Database): { linked: number; logged: number } {
  const count = (source: string) =>
    db
      .select({ n: sql<number>`count(*)` })
      .from(externalLinks)
      .where(eq(externalLinks.source, source))
      .get()?.n ?? 0;
  return { linked: count(COMMS_CONTACT_SOURCE), logged: count(COMMS_LOG_SOURCE) };
}

/** The Comms contact linked to this person, if any (for "Open in Comms"). */
export function commsContactFor(db: Database, personId: string): string | null {
  return (
    db
      .select({ id: externalLinks.externalId })
      .from(externalLinks)
      .where(
        and(eq(externalLinks.source, COMMS_CONTACT_SOURCE), eq(externalLinks.personId, personId)),
      )
      .orderBy(desc(externalLinks.updatedAt))
      .get()?.id ?? null
  );
}
