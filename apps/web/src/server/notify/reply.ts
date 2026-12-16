/**
 * Reply to the morning digest: "called Sarah, snooze Tom 2 weeks" and the
 * CRM does it, then answers with what it did.
 *
 * Off until turned on (Settings → Texts & plan). When on, each digest email
 * goes out with a Message-ID holding a random code, and every couple of
 * minutes the CRM looks (over IMAP, with the same login as the digest's SMTP)
 * for unread replies to one of those codes. A reply only counts when it
 * answers a digest the CRM sent in the last two weeks AND comes from the
 * address the digest goes to. Other mail is never opened or marked read.
 *
 * Commands only change things inside the CRM (log, snooze, note, tick off).
 * Nothing in a reply can send a text or an email to anyone else.
 */
import { randomBytes } from 'node:crypto';
import { and, eq, getSetting, isNull, people, reminders, setSetting, type Database } from '@crm/db';
import {
  addDays,
  fullName,
  parseDigestReply,
  shortDay,
  type NotificationSettings,
} from '@crm/core/shared';
import * as m from '../model/mutations';
import { duePeople } from '../model/today';
import type { EmailMessage } from './email';

// ─── Settings ────────────────────────────────────────────────────────────────

export interface ReplySettings {
  enabled: boolean;
  /** Where replies arrive: usually the SMTP host with imap. in front. */
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
}

export const REPLY_KEY = 'digest.reply';
const IDS_KEY = 'digest.reply_ids';
const LOG_KEY = 'digest.reply_log';
const CHECKED_KEY = 'digest.reply_checked_at';

/** imap.gmail.com for smtp.gmail.com, and so on. */
export function guessImapHost(smtpHost: string): string {
  const h = smtpHost.trim();
  if (!h) return '';
  if (/^smtp\./i.test(h)) return h.replace(/^smtp\./i, 'imap.');
  if (/^mail\./i.test(h)) return h;
  return h;
}

export function replySettings(db: Database, email?: NotificationSettings['email']): ReplySettings {
  const r = (getSetting<Partial<ReplySettings>>(db, REPLY_KEY) ?? {}) as Partial<ReplySettings>;
  const port = Number(r.imapPort);
  return {
    enabled: r.enabled === true,
    imapHost:
      typeof r.imapHost === 'string' && r.imapHost.trim()
        ? r.imapHost.trim()
        : guessImapHost(email?.host ?? ''),
    imapPort: Number.isInteger(port) && port > 0 && port < 65536 ? port : 993,
    imapSecure: r.imapSecure !== false,
  };
}

export function saveReplySettings(db: Database, s: ReplySettings): void {
  setSetting(db, REPLY_KEY, s);
}

// ─── Digest message ids ──────────────────────────────────────────────────────

/** A Message-ID for today's digest; replies to it are recognised later. */
export function newDigestMessageId(db: Database, day: string): string {
  const code = randomBytes(12).toString('hex');
  const list = (getSetting<{ code: string; day: string }[]>(db, IDS_KEY) ?? []).filter(
    (x) => x.day >= addDays(day, -14),
  );
  setSetting(db, IDS_KEY, [...list.slice(-40), { code, day }]);
  return `<crm-digest.${day}.${code}@personal-crm.local>`;
}

/** The digest day a reply answers, if it answers one we sent. */
export function digestDayFor(db: Database, headers: string): string | null {
  const list = getSetting<{ code: string; day: string }[]>(db, IDS_KEY) ?? [];
  for (const m of headers.matchAll(/crm-digest\.(\d{4}-\d{2}-\d{2})\.([0-9a-f]{24})@/g)) {
    const hit = list.find((x) => x.code === m[2] && x.day === m[1]);
    if (hit) return hit.day;
  }
  return null;
}

// ─── Doing what a reply says ─────────────────────────────────────────────────

export interface ReplyOutcome {
  /** The words it acted on. */
  text: string;
  ok: boolean;
  /** What it did, or why it couldn't. */
  message: string;
}

type Person = { id: string; firstName: string; lastName: string | null; nickname: string | null };

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9' -]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Who a name means: an exact full name, else a unique first name or
 * nickname, preferring people in today's digest. Ambiguous names are
 * returned as choices, never guessed.
 */
export function resolvePerson(
  all: Person[],
  name: string,
  prefer: Set<string>,
): { person: Person } | { error: string } {
  const n = norm(name);
  if (!n) return { error: 'No name given.' };
  const full = all.filter(
    (p) => norm(fullName(p)) === n || norm(`${p.nickname ?? ''} ${p.lastName ?? ''}`) === n,
  );
  const pickFrom = (list: Person[]) => {
    if (list.length === 1) return { person: list[0]! };
    const preferred = list.filter((p) => prefer.has(p.id));
    if (preferred.length === 1) return { person: preferred[0]! };
    return null;
  };
  const exact = pickFrom(full);
  if (exact) return exact;
  // "Sarah C" → first name plus last initial.
  const parts = n.split(' ');
  const firstMatches = all.filter(
    (p) => norm(p.firstName) === parts[0] || (p.nickname && norm(p.nickname) === parts[0]),
  );
  const narrowed =
    parts.length > 1
      ? firstMatches.filter((p) => norm(p.lastName ?? '').startsWith(parts.slice(1).join(' ')))
      : firstMatches;
  const byFirst = pickFrom(narrowed);
  if (byFirst) return byFirst;
  if (!narrowed.length) return { error: `No one called “${name}” in your CRM.` };
  const names = narrowed.slice(0, 4).map((p) => fullName(p));
  return { error: `Which ${name}? ${names.join(' or ')}. Reply with the full name.` };
}

const TOUCH_WORDS: Record<string, string> = {
  call: 'call',
  text: 'text',
  meet: 'meetup',
  video: 'video call',
  email: 'email',
  other: 'check-in',
};

/**
 * Do each command in a reply (or, with `dryRun`, only say what would
 * happen). Returns one outcome per command, in order.
 */
export function applyReply(
  db: Database,
  body: string,
  today: string,
  now = new Date(),
  opts: { dryRun?: boolean } = {},
): ReplyOutcome[] {
  const cmds = parseDigestReply(body, today);
  const all = db
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
    })
    .from(people)
    .where(and(isNull(people.deletedAt), isNull(people.archivedAt)))
    .all();
  const prefer = new Set(duePeople(db, now, { soon: true }).map((p) => p.id));
  const out: ReplyOutcome[] = [];
  const dry = opts.dryRun === true;

  const resolveAll = (names: string[]) => {
    const found: Person[] = [];
    for (const name of names) {
      const r = resolvePerson(all, name, prefer);
      if ('error' in r) return { error: r.error };
      if (!found.some((f) => f.id === r.person.id)) found.push(r.person);
    }
    return { people: found };
  };
  const list = (ps: Person[]) => ps.map((p) => fullName(p)).join(', ');

  for (const c of cmds) {
    try {
      if (c.kind === 'unknown') {
        out.push({
          text: c.text,
          ok: false,
          message: 'Didn’t understand this line, so it was skipped.',
        });
        continue;
      }
      if (c.kind === 'done') {
        // A reminder by its words first ("done send Tom the deck").
        const t = c.target.toLowerCase();
        const open = db
          .select()
          .from(reminders)
          .where(and(isNull(reminders.doneAt), isNull(reminders.deletedAt)))
          .all()
          .filter((r) => {
            const title = r.title.toLowerCase();
            return t.length >= 3 && (title.includes(t) || t.includes(title));
          });
        if (open.length === 1) {
          if (!dry) m.completeReminder(db, open[0]!.id, today);
          out.push({ text: c.text, ok: true, message: `Ticked off “${open[0]!.title}”.` });
          continue;
        }
      }
      if (c.kind === 'touch' || c.kind === 'done') {
        const r = resolveAll(c.names);
        if ('error' in r) {
          out.push({ text: c.text, ok: false, message: r.error! });
          continue;
        }
        const kind = c.kind === 'touch' ? c.touch : 'other';
        const occurredAt =
          c.kind === 'touch' && c.yesterday ? new Date(now.getTime() - 864e5) : now;
        if (!dry) m.logTouch(db, { personIds: r.people.map((p) => p.id), kind, occurredAt });
        out.push({
          text: c.text,
          ok: true,
          message: `Logged a ${TOUCH_WORDS[kind]} with ${list(r.people)}${c.kind === 'touch' && c.yesterday ? ' (yesterday)' : ''}.`,
        });
        continue;
      }
      if (c.kind === 'snooze') {
        const r = resolveAll(c.names);
        if ('error' in r) {
          out.push({ text: c.text, ok: false, message: r.error! });
          continue;
        }
        if (!dry) for (const p of r.people) m.snoozePerson(db, p.id, c.until);
        out.push({
          text: c.text,
          ok: true,
          message: `Snoozed ${list(r.people)} until ${shortDay(c.until)}.`,
        });
        continue;
      }
      if (c.kind === 'note') {
        const r = resolveAll(c.names);
        if ('error' in r) {
          out.push({ text: c.text, ok: false, message: r.error! });
          continue;
        }
        if (!dry) for (const p of r.people) m.createNote(db, { personId: p.id, body: c.body });
        out.push({ text: c.text, ok: true, message: `Added a note to ${list(r.people)}.` });
      }
    } catch (err) {
      out.push({
        text: c.text,
        ok: false,
        message: err instanceof m.InputError ? err.message : 'Something went wrong with this one.',
      });
    }
  }
  return out;
}

// ─── The inbox ───────────────────────────────────────────────────────────────

export interface IncomingReply {
  from: string;
  subject: string;
  /** In-Reply-To and References, joined. */
  refs: string;
  messageId: string;
  text: string;
}

/**
 * Reads the mailbox. `want` sees each unread message's headers and says
 * whether to open it; `handle` gets the ones opened. Only messages `handle`
 * returns true for are marked read. (The IMAP version is in imap.ts.)
 */
export type MailReader = (
  cfg: { host: string; port: number; secure: boolean; user: string; pass: string },
  want: (h: { from: string; refs: string }) => boolean,
  handle: (mail: IncomingReply) => Promise<boolean>,
) => Promise<void>;

export interface ReplyLogEntry {
  at: string;
  subject: string;
  outcomes: ReplyOutcome[];
}

export function replyLog(db: Database): ReplyLogEntry[] {
  return getSetting<ReplyLogEntry[]>(db, LOG_KEY) ?? [];
}

export function lastReplyCheck(db: Database): string | null {
  return getSetting<string>(db, CHECKED_KEY) ?? null;
}

const addr = (s: string) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim().toLowerCase();

/** The answer sent back after acting on a reply. */
export function replyAnswer(
  subject: string,
  outcomes: ReplyOutcome[],
  inReplyTo: string,
): EmailMessage {
  const done = outcomes.filter((o) => o.ok);
  const skipped = outcomes.filter((o) => !o.ok);
  const lines = [
    done.length ? 'Done:' : 'Nothing was changed.',
    ...done.map((o) => `- ${o.message}`),
    ...(skipped.length
      ? ['', 'Skipped:', ...skipped.map((o) => `- “${o.text}”: ${o.message}`)]
      : []),
    '',
    'Reply again with lines like “called Sarah”, “snooze Tom 2 weeks”, “done send the deck” or “note Mia: moving to Austin”.',
  ];
  const text = lines.join('\n');
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return {
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    text,
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">${lines.map((l) => (l ? `<div>${esc(l)}</div>` : '<br>')).join('')}</div>`,
    inReplyTo,
  };
}

/**
 * Look for replies to the digest and act on them. Throttled to every two
 * minutes; does nothing unless replies are on and email is set up.
 */
export async function checkReplies(
  db: Database,
  s: NotificationSettings,
  deps: {
    read: MailReader;
    send: (s: NotificationSettings['email'], msg: EmailMessage) => Promise<void>;
    pass: string | null;
  },
  now = new Date(),
  opts: { force?: boolean } = {},
): Promise<{ handled: number }> {
  const r = replySettings(db, s.email);
  if (!r.enabled || !r.imapHost || !s.email.to || !s.email.user) return { handled: 0 };
  const last = lastReplyCheck(db);
  if (!opts.force && last && now.getTime() - new Date(last).getTime() < 110_000)
    return { handled: 0 };
  setSetting(db, CHECKED_KEY, now.toISOString());
  const owner = addr(s.email.to);
  let handled = 0;
  await deps.read(
    {
      host: r.imapHost,
      port: r.imapPort,
      secure: r.imapSecure,
      user: s.email.user,
      pass: deps.pass ?? '',
    },
    (h) => addr(h.from) === owner && /crm-digest\./.test(h.refs),
    async (mail) => {
      if (addr(mail.from) !== owner) return false;
      const day = digestDayFor(db, mail.refs);
      if (!day) return false;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: s.timeZone }).format(now);
      const outcomes = applyReply(db, mail.text, today, now);
      handled++;
      const log = replyLog(db);
      setSetting(
        db,
        LOG_KEY,
        [{ at: now.toISOString(), subject: mail.subject.slice(0, 200), outcomes }, ...log].slice(
          0,
          20,
        ),
      );
      try {
        await deps.send(s.email, replyAnswer(mail.subject, outcomes, mail.messageId));
      } catch (err) {
        console.error('[notify] reply answer failed:', err);
      }
      return true;
    },
  );
  return { handled };
}
