/**
 * Email auto-log. The mailbox reader (server/email/imap.ts) or the Mac app
 * hands over emails as `IncomingEmail`s; this file keeps the ones that
 * involve people here, logs them as touches (one per conversation per day),
 * and answers "when did we last email?" and "what haven't I answered?".
 *
 * Only headers, the subject and a 200-character snippet are stored, and only
 * for emails with someone in the CRM. Bodies are read in memory for the
 * snippet and the job-change radar, then dropped.
 */
import {
  and,
  contactMethods,
  desc,
  emailMessages,
  emailPeople,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  people,
  sql,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import {
  companyFromDomain,
  emailDomain,
  fullName,
  isWorkDomain,
  normalizeContact,
  parseSignature,
  sameCompany,
  snippetOf,
} from '@crm/core';
import { logTouch, refreshLastTouch } from './mutations';
import { considerJobChange } from './job-radar';

export interface EmailAddress {
  email: string;
  name?: string | null;
}

/** One email as read from a mailbox. */
export interface IncomingEmail {
  /** RFC 5322 Message-ID (angle brackets optional). */
  messageId: string;
  /** Gmail's X-GM-THRID, when there is one. */
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string[] | null;
  from: EmailAddress;
  to?: EmailAddress[] | null;
  cc?: EmailAddress[] | null;
  subject?: string | null;
  /** ISO instant. */
  date: string;
  /** Plain text of the body (only read, never stored). */
  text?: string | null;
  /** A mailing list, newsletter or automated message. */
  bulk?: boolean;
}

export interface EmailOptions {
  /** Your own addresses: mail from these is "you wrote". */
  me: string[];
  /** Log emails as touches (resets cadences). */
  logTouches: boolean;
  /** Look for job changes in signatures and new work addresses. */
  radar: boolean;
  now?: Date;
}

/** Emails saved per transaction. */
const BATCH = 100;

export interface IngestResult {
  seen: number;
  stored: number;
  logged: number;
  jobChanges: number;
}

const AUTOMATED =
  /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounce[s]?)[+@.-]/i;

const bare = (id: string | null | undefined) =>
  (id ?? '')
    .trim()
    .replace(/^<+|>+$/g, '')
    .trim();

const lc = (e: string | null | undefined) => (e ? normalizeContact('email', e) : null);

const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

interface Known {
  id: string;
  firstName: string;
  lastName: string | null;
  nickname: string | null;
}

/** Everyone's email addresses, and full names for spotting a new work address. */
function directory(db: Database) {
  const byEmail = new Map<string, Known>();
  for (const r of db
    .select({
      value: contactMethods.value,
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
    })
    .from(contactMethods)
    .innerJoin(people, eq(people.id, contactMethods.personId))
    .where(and(eq(contactMethods.kind, 'email'), isNull(people.deletedAt)))
    .all()) {
    const key = lc(r.value);
    if (key && !byEmail.has(key)) byEmail.set(key, r);
  }
  let byName: Map<string, Known[]> | null = null;
  const named = (full: string): Known | null => {
    if (!byName) {
      byName = new Map();
      for (const p of db
        .select({
          id: people.id,
          firstName: people.firstName,
          lastName: people.lastName,
          nickname: people.nickname,
        })
        .from(people)
        .where(isNull(people.deletedAt))
        .all()) {
        if (!p.lastName) continue;
        const k = `${p.firstName} ${p.lastName}`.toLowerCase().replace(/\s+/g, ' ');
        byName.set(k, [...(byName.get(k) ?? []), p]);
      }
    }
    const hits = byName.get(full.toLowerCase().replace(/\s+/g, ' ').trim()) ?? [];
    return hits.length === 1 ? hits[0]! : null; // two people with that name: don't guess
  };
  return { byEmail, named };
}

function emailsOf(db: Database, personId: string): string[] {
  return db
    .select({ value: contactMethods.value })
    .from(contactMethods)
    .where(and(eq(contactMethods.personId, personId), eq(contactMethods.kind, 'email')))
    .all()
    .map((r) => r.value.toLowerCase());
}

/**
 * A quick test for whether an email is worth reading: someone here sent it
 * or got it, or it's from someone here by full name (a new address, for the
 * radar). Used by the mailbox reader before downloading any body.
 */
export function emailFilter(db: Database, me: string[]): (e: IncomingEmail) => boolean {
  const { byEmail, named } = directory(db);
  const mine = new Set(me.map(lc));
  return (e) => {
    const from = lc(e.from?.email);
    if (from && !mine.has(from) && byEmail.has(from)) return true;
    for (const a of [...(e.to ?? []), ...(e.cc ?? [])]) {
      const k = lc(a?.email);
      if (k && !mine.has(k) && byEmail.has(k)) return true;
    }
    return !!(from && !mine.has(from) && e.from.name && named(e.from.name));
  };
}

/** Which conversation an email belongs to. */
function threadKeyFor(db: Database, e: IncomingEmail, messageId: string): string {
  if (e.threadId) return `gm:${e.threadId}`;
  const refs = [...(e.references ?? []), e.inReplyTo ?? ''].map(bare).filter(Boolean);
  if (refs.length) {
    const known = db
      .select({ threadKey: emailMessages.threadKey })
      .from(emailMessages)
      .where(inArray(emailMessages.messageId, refs.slice(-50)))
      .get();
    if (known) return known.threadKey;
    return refs[0]!;
  }
  return messageId;
}

/**
 * Keep the emails that involve people here, log touches, and run the
 * job-change radar. Safe to call again with the same emails: each
 * Message-ID is stored once.
 */
export function ingestEmails(
  db: Database,
  emails: IncomingEmail[],
  opts: EmailOptions,
): IngestResult {
  const now = opts.now ?? new Date();
  const me = new Set(opts.me.map(lc).filter((e): e is string => !!e));
  const result: IngestResult = { seen: 0, stored: 0, logged: 0, jobChanges: 0 };
  const { byEmail, named } = directory(db);

  const list = emails
    .filter((e) => e && typeof e.messageId === 'string' && bare(e.messageId) && e.from?.email)
    .map((e) => ({ e, at: new Date(e.date) }))
    .filter(({ at }) => !Number.isNaN(at.getTime()) && at.getTime() <= now.getTime() + 86_400_000)
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  // The newest email with a body from each person, for the radar.
  const latestFrom = new Map<
    string,
    { e: IncomingEmail; at: Date; who: Known; viaName: boolean }
  >();

  const keep = (db: Database, batch: typeof list) => {
    for (const { e, at } of batch) {
      result.seen++;
      const messageId = bare(e.messageId);
      const from = lc(e.from.email)!;
      if (e.bulk || AUTOMATED.test(from)) continue;
      const out = me.has(from);
      const recipients = [
        ...(e.to ?? []).map((a) => ({ a, role: 'to' as const })),
        ...(e.cc ?? []).map((a) => ({ a, role: 'cc' as const })),
      ];

      const involved = new Map<string, 'from' | 'to' | 'cc'>();
      const sender = out ? null : byEmail.get(from);
      if (sender) involved.set(sender.id, 'from');
      for (const { a, role } of recipients) {
        const key = lc(a?.email);
        if (!key || me.has(key)) continue;
        const p = byEmail.get(key);
        if (p && !involved.has(p.id)) involved.set(p.id, role);
      }

      if (!out && !sender && opts.radar && e.from.name) {
        // Someone here by full name, writing from a work address they don't have yet.
        const who = named(e.from.name);
        const domain = emailDomain(from);
        if (
          who &&
          isWorkDomain(domain) &&
          !emailsOf(db, who.id).some((x) => x.endsWith(`@${domain}`))
        )
          latestFrom.set(who.id, { e, at, who, viaName: true });
      }
      if (sender && opts.radar && e.text)
        latestFrom.set(sender.id, { e, at, who: sender, viaName: false });

      if (involved.size === 0) continue;
      const exists = db
        .select({ id: emailMessages.id })
        .from(emailMessages)
        .where(eq(emailMessages.messageId, messageId))
        .get();
      if (exists) continue;

      const subject = e.subject?.trim() || null;
      const ids = [...involved.keys()];
      db.transaction((tx) => {
        const t = tx as unknown as Database;
        const threadKey = threadKeyFor(t, e, messageId);
        const row = t
          .insert(emailMessages)
          .values({
            messageId,
            threadKey,
            direction: out ? 'out' : 'in',
            fromEmail: from,
            fromName: e.from.name?.trim() || null,
            subject,
            snippet: snippetOf(e.text),
            sentAt: at,
          })
          .returning({ id: emailMessages.id })
          .get();
        for (const [personId, role] of involved)
          t.insert(emailPeople).values({ emailId: row.id, personId, role }).run();
        result.stored++;

        if (!opts.logTouches || at.getTime() > now.getTime() + 5 * 60_000) return;
        // One touch per conversation per day: an earlier email in this thread today owns it.
        const day = localDay(at);
        const sameDay = t
          .select({ touchId: emailMessages.touchId, sentAt: emailMessages.sentAt })
          .from(emailMessages)
          .innerJoin(touches, eq(touches.id, emailMessages.touchId))
          .where(
            and(
              eq(emailMessages.threadKey, threadKey),
              isNotNull(emailMessages.touchId),
              isNull(touches.deletedAt),
            ),
          )
          .all()
          .find((r) => localDay(r.sentAt) === day);
        if (sameDay?.touchId) {
          for (const personId of ids)
            t.insert(touchPeople)
              .values({ touchId: sameDay.touchId, personId })
              .onConflictDoNothing()
              .run();
          refreshLastTouch(t, ids);
          t.update(emailMessages)
            .set({ touchId: sameDay.touchId })
            .where(eq(emailMessages.id, row.id))
            .run();
          return;
        }
        const name = sender ? sender.nickname || sender.firstName : null;
        const body = out
          ? (subject ?? '(no subject)')
          : `${name ?? 'They'} wrote: ${subject ?? '(no subject)'}`;
        const touchId = logTouch(t, { personIds: ids, kind: 'email', occurredAt: at, body });
        t.update(emailMessages).set({ touchId }).where(eq(emailMessages.id, row.id)).run();
        result.logged++;
      });
    }
  };
  // Saving to disk after each email took longer than the work, and all of them in
  // one go would hold up a tap that wants to save: a hundred at a time.
  for (let i = 0; i < list.length; i += BATCH) {
    db.transaction((tx) => keep(tx as unknown as Database, list.slice(i, i + BATCH)));
  }

  if (opts.radar) {
    for (const [personId, { e, at, who, viaName }] of latestFrom) {
      const from = lc(e.from.email)!;
      const domain = emailDomain(from);
      const sig = parseSignature(e.text, who);
      let finding: Parameters<typeof considerJobChange>[2] | null = null;
      if (sig) {
        // At a work address the signature must agree with the domain; at a
        // personal one (gmail) it has to name a title too, to be believable.
        const agrees = isWorkDomain(domain)
          ? sameCompany(sig.company, companyFromDomain(domain)) || sameCompany(sig.company, domain!)
          : !!sig.title;
        if (agrees)
          finding = {
            company: sig.company,
            title: sig.title,
            via: 'email',
            evidence: `Email signature: “${sig.lines.join(' · ')}”`,
            seenAt: at,
            email: viaName ? e.from.email : null,
          };
      }
      if (!finding && viaName && domain) {
        finding = {
          company: companyFromDomain(domain),
          title: null,
          via: 'email',
          evidence: `Wrote from ${e.from.email}`,
          seenAt: at,
          email: e.from.email,
        };
      }
      if (finding && viaName && sig && !finding.email) finding.email = e.from.email;
      if (finding && considerJobChange(db, personId, finding)) result.jobChanges++;
    }
  }
  return result;
}

// ─── Reading ──────────────────────────────────────────────────────────────────

export interface EmailRow {
  id: string;
  messageId: string;
  direction: 'in' | 'out';
  fromName: string | null;
  fromEmail: string;
  subject: string | null;
  snippet: string | null;
  sentAt: Date;
}

export interface Unanswered extends EmailRow {
  personId: string;
  personName: string;
  /** Emails in the conversation. */
  count: number;
}

/**
 * Conversations whose latest email came from someone here and that you
 * haven't answered or marked as handled, newest first. Only the last
 * `days` days, so a years-old thread doesn't nag forever.
 */
export function unansweredEmails(
  db: Database,
  opts: { personId?: string; days?: number; now?: Date; limit?: number } = {},
): Unanswered[] {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.days ?? 30) * 86_400_000);
  const latest = db
    .select({
      threadKey: emailMessages.threadKey,
      last: sql<number>`max(${emailMessages.sentAt})`.as('last'),
      count: sql<number>`count(*)`.as('count'),
    })
    .from(emailMessages)
    .groupBy(emailMessages.threadKey)
    .as('latest');
  const rows = db
    .select({
      id: emailMessages.id,
      messageId: emailMessages.messageId,
      direction: emailMessages.direction,
      fromName: emailMessages.fromName,
      fromEmail: emailMessages.fromEmail,
      subject: emailMessages.subject,
      snippet: emailMessages.snippet,
      sentAt: emailMessages.sentAt,
      count: latest.count,
      personId: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
    })
    .from(emailMessages)
    .innerJoin(
      latest,
      and(
        eq(latest.threadKey, emailMessages.threadKey),
        sql`${latest.last} = ${emailMessages.sentAt}`,
      ),
    )
    .innerJoin(
      emailPeople,
      and(eq(emailPeople.emailId, emailMessages.id), eq(emailPeople.role, 'from')),
    )
    .innerJoin(people, eq(people.id, emailPeople.personId))
    .where(
      and(
        eq(emailMessages.direction, 'in'),
        isNull(emailMessages.handledAt),
        gte(emailMessages.sentAt, since),
        isNull(people.deletedAt),
        isNull(people.archivedAt),
        opts.personId ? eq(people.id, opts.personId) : undefined,
      ),
    )
    .orderBy(desc(emailMessages.sentAt))
    .limit(opts.limit ?? 200)
    .all();
  return rows.map(({ firstName, lastName, ...r }) => ({
    ...r,
    direction: r.direction as 'in' | 'out',
    personName: fullName({ firstName, lastName }),
  }));
}

export interface PersonEmail {
  last: EmailRow | null;
  unanswered: Unanswered[];
  /** Emails in the last 90 days. */
  recent: number;
}

/** The email card on someone's page. */
export function personEmail(db: Database, personId: string, now = new Date()): PersonEmail {
  const last =
    db
      .select({
        id: emailMessages.id,
        messageId: emailMessages.messageId,
        direction: emailMessages.direction,
        fromName: emailMessages.fromName,
        fromEmail: emailMessages.fromEmail,
        subject: emailMessages.subject,
        snippet: emailMessages.snippet,
        sentAt: emailMessages.sentAt,
      })
      .from(emailMessages)
      .innerJoin(emailPeople, eq(emailPeople.emailId, emailMessages.id))
      .where(eq(emailPeople.personId, personId))
      .orderBy(desc(emailMessages.sentAt))
      .limit(1)
      .get() ?? null;
  const recent =
    db
      .select({ n: sql<number>`count(*)` })
      .from(emailMessages)
      .innerJoin(emailPeople, eq(emailPeople.emailId, emailMessages.id))
      .where(
        and(
          eq(emailPeople.personId, personId),
          gte(emailMessages.sentAt, new Date(now.getTime() - 90 * 86_400_000)),
        ),
      )
      .get()?.n ?? 0;
  return {
    last: last ? { ...last, direction: last.direction as 'in' | 'out' } : null,
    unanswered: unansweredEmails(db, { personId, now, days: 60 }),
    recent,
  };
}

/** "No reply needed" (or put it back, for Undo). */
export function setEmailHandled(
  db: Database,
  id: string,
  handled: boolean,
  now = new Date(),
): void {
  db.update(emailMessages)
    .set({ handledAt: handled ? now : null })
    .where(eq(emailMessages.id, id))
    .run();
}

export function emailCount(db: Database): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(emailMessages)
      .get()?.n ?? 0
  );
}
