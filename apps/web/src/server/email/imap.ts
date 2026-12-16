/**
 * Reads the owner's mailbox over IMAP (read-only) and hands the emails that
 * involve people here to `ingestEmails`. Gmail is read through All Mail
 * (which holds sent mail too, with Gmail's thread ids); other providers
 * through the inbox and the Sent folder. The first sync reads back
 * `lookbackDays`; later ones only what's new since the last UID.
 *
 * Bodies are only downloaded for emails with someone in the CRM, read in
 * memory for a snippet and the job-change radar, and never stored.
 */
import { ImapFlow, type FetchMessageObject, type MessageAddressObject } from 'imapflow';
import { simpleParser } from 'mailparser';
import type { Database } from '@crm/db';
import { emailFilter, ingestEmails, type IncomingEmail } from '../model/email';
import {
  getEmailSettings,
  getEmailState,
  myAddresses,
  readPassword,
  saveEmailState,
  type EmailRun,
  type EmailSettings,
} from './settings';

/** Most emails read from one folder on the first sync. */
const FIRST_SYNC_MAX = 4000;
const CHUNK = 200;
const BODY_BYTES = 96 * 1024;

export interface Connection {
  host: string;
  port: number;
  user: string;
  password: string;
}

function client(c: Connection): ImapFlow {
  return new ImapFlow({
    host: c.host,
    port: c.port,
    secure: c.port === 993,
    auth: { user: c.user, pass: c.password },
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 120_000,
  });
}

/** Turn a connection error into something a person can act on. */
export function friendlyError(err: unknown, host: string): string {
  const e = err as {
    authenticationFailed?: boolean;
    code?: string;
    message?: string;
    responseText?: string;
  };
  if (
    e?.authenticationFailed ||
    /AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed/i.test(
      `${e?.responseText ?? ''} ${e?.message ?? ''}`,
    )
  )
    return 'Your email or password was refused. Use an app password, not your normal password.';
  if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_AGAIN')
    return `Couldn’t find ${host}. Check the server name and that this Mac is online.`;
  if (e?.code === 'ECONNREFUSED')
    return `${host} refused the connection. Check the server and port.`;
  if (e?.code === 'ETIMEDOUT' || /timeout/i.test(e?.message ?? ''))
    return `${host} didn’t answer in time. Try again in a minute.`;
  if (/certificate|self.signed|TLS/i.test(e?.message ?? ''))
    return `${host}’s security certificate isn’t valid.`;
  return `Couldn’t read your email: ${(e?.responseText || e?.message || 'unknown error').slice(0, 200)}`;
}

/** Sign in and look at the folders, without reading any mail. */
export async function testConnection(
  c: Connection,
): Promise<{ ok: true; folders: number } | { ok: false; error: string }> {
  const imap = client(c);
  imap.on('error', () => {});
  try {
    await imap.connect();
    const list = await imap.list();
    return { ok: true, folders: list.length };
  } catch (err) {
    return { ok: false, error: friendlyError(err, c.host) };
  } finally {
    await imap.logout().catch(() => imap.close());
  }
}

const addr = (list: MessageAddressObject[] | undefined) =>
  (list ?? []).filter((a) => a.address).map((a) => ({ email: a.address!, name: a.name || null }));

function header(raw: Buffer | undefined, name: string): string | null {
  if (!raw) return null;
  const text = raw.toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
  const m = new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(text);
  return m ? m[1]!.trim() : null;
}

function isBulk(raw: Buffer | undefined): boolean {
  if (header(raw, 'list-id') || header(raw, 'list-unsubscribe')) return true;
  if (/^(bulk|list|junk)$/i.test(header(raw, 'precedence') ?? '')) return true;
  const auto = header(raw, 'auto-submitted');
  return !!auto && !/^no$/i.test(auto);
}

interface Light {
  uid: number;
  email: IncomingEmail;
  wanted: boolean;
}

function toLight(msg: FetchMessageObject, wanted: (e: IncomingEmail) => boolean): Light | null {
  const env = msg.envelope;
  const from = addr(env?.from)[0] ?? addr(env?.sender)[0];
  if (!env || !from) return null;
  const date = env.date ?? msg.internalDate;
  const refs = (header(msg.headers, 'references') ?? '').match(/<[^>]+>/g) ?? [];
  const email: IncomingEmail = {
    messageId: env.messageId || `uid-${msg.uid}@${from.email}`,
    threadId: msg.threadId ?? null,
    inReplyTo: env.inReplyTo ?? null,
    references: refs,
    from,
    to: addr(env.to),
    cc: addr(env.cc),
    subject: env.subject ?? null,
    date: (date instanceof Date ? date : new Date(String(date))).toISOString(),
    bulk: isBulk(msg.headers),
  };
  return { uid: msg.uid, email, wanted: !email.bulk && wanted(email) };
}

/** Which folders to read: Gmail's All Mail, or the inbox and Sent. */
async function folders(imap: ImapFlow): Promise<string[]> {
  const list = await imap.list();
  const all = list.find((f) => f.specialUse === '\\All');
  if (all) return [all.path];
  const sent = list.find((f) => f.specialUse === '\\Sent');
  return ['INBOX', ...(sent ? [sent.path] : [])];
}

/**
 * Read what's new and log it. Never throws: failures are recorded in the
 * run (shown in Settings → Email) and the next run picks up where this one
 * stopped.
 */
export async function syncMailbox(
  db: Database,
  secret: string,
  opts: { now?: Date } = {},
): Promise<EmailRun> {
  const now = opts.now ?? new Date();
  const settings: EmailSettings = getEmailSettings(db);
  const run: EmailRun = {
    at: now.toISOString(),
    ok: false,
    error: null,
    seen: 0,
    stored: 0,
    logged: 0,
    jobChanges: 0,
  };
  const finish = (r: EmailRun) => {
    const state = getEmailState(db);
    saveEmailState(db, { ...state, last: r, lastOk: r.ok ? r.at : state.lastOk });
    return r;
  };
  const password = readPassword(db, secret);
  if (!settings.user || !password || !settings.host)
    return finish({ ...run, error: 'Connect your email in Settings → Email first.' });

  const imap = client({ host: settings.host, port: settings.port, user: settings.user, password });
  imap.on('error', () => {});
  const me = myAddresses(db);
  try {
    await imap.connect();
    for (const path of await folders(imap)) {
      const lock = await imap.getMailboxLock(path, { readOnly: true });
      try {
        const box = imap.mailbox;
        if (!box) continue;
        const uidValidity = String(box.uidValidity);
        const state = getEmailState(db);
        const prev = state.folders[path];
        let uids: number[];
        if (prev && prev.uidValidity === uidValidity) {
          if (box.uidNext && box.uidNext <= prev.lastUid + 1) continue;
          const found = await imap.search({ uid: `${prev.lastUid + 1}:*` }, { uid: true });
          uids = (found || []).filter((u) => u > prev.lastUid);
        } else {
          const since = new Date(now.getTime() - settings.lookbackDays * 86_400_000);
          const found = await imap.search({ since }, { uid: true });
          uids = (found || []).slice(-FIRST_SYNC_MAX);
        }
        uids.sort((a, b) => a - b);

        for (let i = 0; i < uids.length; i += CHUNK) {
          const chunk = uids.slice(i, i + CHUNK);
          // Re-read who's in the CRM each chunk: cheap, and catches people added meanwhile.
          const wanted = emailFilter(db, me);
          const lights: Light[] = [];
          for await (const msg of imap.fetch(
            chunk.join(','),
            {
              uid: true,
              envelope: true,
              internalDate: true,
              threadId: true,
              headers: [
                'references',
                'list-id',
                'list-unsubscribe',
                'precedence',
                'auto-submitted',
              ],
            },
            { uid: true },
          )) {
            const l = toLight(msg, wanted);
            if (l) lights.push(l);
          }
          const need = lights.filter((l) => l.wanted).map((l) => l.uid);
          if (need.length) {
            const byUid = new Map(lights.map((l) => [l.uid, l]));
            for await (const msg of imap.fetch(
              need.join(','),
              { uid: true, source: { maxLength: BODY_BYTES } },
              { uid: true },
            )) {
              const l = byUid.get(msg.uid);
              if (!l || !msg.source) continue;
              try {
                const parsed = await simpleParser(msg.source, {
                  skipHtmlToText: false,
                  skipImageLinks: true,
                  skipTextLinks: true,
                  skipTextToHtml: true,
                });
                l.email.text = parsed.text ?? null;
              } catch {
                // A cut-off or odd message: keep the headers, skip the text.
              }
            }
          }
          const res = ingestEmails(
            db,
            lights.filter((l) => l.wanted).map((l) => l.email),
            { me, logTouches: settings.logTouches, radar: settings.radar, now },
          );
          run.seen += lights.length;
          run.stored += res.stored;
          run.logged += res.logged;
          run.jobChanges += res.jobChanges;
          const s = getEmailState(db);
          s.folders[path] = { uidValidity, lastUid: chunk[chunk.length - 1]! };
          saveEmailState(db, s);
        }
        if (!uids.length && (!prev || prev.uidValidity !== uidValidity)) {
          const s = getEmailState(db);
          s.folders[path] = { uidValidity, lastUid: Math.max(0, (box.uidNext ?? 1) - 1) };
          saveEmailState(db, s);
        }
      } finally {
        lock.release();
      }
    }
    return finish({ ...run, ok: true });
  } catch (err) {
    return finish({ ...run, error: friendlyError(err, settings.host) });
  } finally {
    await imap.logout().catch(() => imap.close());
  }
}
