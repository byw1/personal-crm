import { timingSafeEqual } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  backupConfig,
  backupDir,
  backupHistory,
  checkBackupDir,
  createShortCode,
  getDb,
  listBackups,
  ownerAccount,
  restoreFromBackup,
  saveBackupConfig,
} from '@crm/db';
import { accessUrls, enableTailscaleServe } from '@/server/ops/access';
import { runJob, withJobsStopped } from '@/server/jobs/host';
import { exclusive } from '@/server/ops/backup-runner';
import { systemStatus } from '@/server/ops/status';
import { listVersions, switchVersion } from '@/server/ops/versions';
import {
  syncAppleContacts,
  syncCalendar,
  syncStatus,
  type AppleContact,
  type CalendarEvent,
} from '@/server/model/sync';
import { ackMac, makeMeetingPings, pendingForMac } from '@/server/notify/engine';
import { loadNotifySettings } from '@/server/notify/settings';
import { syncCalendarTrips } from '@/server/model/network-trips';
import type { TripEvent } from '@crm/core/shared';
import { photosStatus, saveThumb, syncPhotos } from '@/server/model/photos';
import { localCapturePreview, localCaptureSave } from '@/server/model/local-capture';
import { InputError } from '@/server/model/mutations';
import { commsStatus, ingestComms, type CommsPayload } from '@/server/model/messages';
import { ingestEmails, type IncomingEmail } from '@/server/model/email';
import { getEmailSettings, myAddresses } from '@/server/email/settings';
import { actionsFor, performForNotification, type NotifyAction } from '@/server/notify/act';
import { claimForMac, outboxForMac, reportFromMac } from '@/server/model/outbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The Mac app's window onto the server (apps/mac). Not for browsers: every
 * call needs `Authorization: Bearer <CRM_LOCAL_TOKEN>`, a random token the app
 * generates and hands only to the server process it starts. Without that
 * variable this whole route answers 404.
 *
 *   GET  status            version, service, database, disks, backups, errors
 *   GET  access            addresses (LAN, crm.local, Tailscale)
 *   POST tailscale         `tailscale serve --bg <port>`
 *   POST password/code     a 15-minute code for setting a new password at /recover
 *   GET  backups           settings, history and the list of backups
 *   PUT  backups           { dir, keep, hour, enabled }
 *   POST backups/run       back up now
 *   POST backups/restore   { name }
 *   GET  versions          every release, whether this Mac can use it, what going back removes
 *   POST versions/switch   { version } newer or older; the app then installs it
 *   GET  sync              suggestion counts, last syncs, calendar settings
 *   POST contacts/sync     { contacts: AppleContact[], complete } from Apple Contacts
 *   POST calendar/sync     { events: CalendarEvent[], from, to } from the Mac's calendars
 *   POST trips/sync        { events } the next 60 days, for travel mode's trips
 *   POST email/sync        { emails: IncomingEmail[], me } (e.g. from Mail on the Mac): logs
 *                          emails with people here and runs the job-change radar
 *
 * The two sync routes only add suggestions to /suggestions (see
 * server/model/sync.ts); nothing about a person changes until it's accepted.
 *   GET  comms             Messages & calls: last sync, people waiting on you
 *   POST comms/sync        { days, threads, calls, captures } from Messages and
 *                          the call history (server/model/messages.ts)
 *   GET  notifications     notifications to show now (digest, reminders, birthdays)
 *   POST notifications/ack { ids } shown; don't send again
 *
 *   GET  photos            Apple Photos: last sync, who "me" is, links
 *   POST photos/sync       { people: PhotosPersonIn[] } named faces from Photos
 *   POST photos/thumb      { id, asset, jpeg } a small copy of someone's newest photo
 *   POST capture/preview   { text } what the ⌥Space capture would save
 *   POST capture/save      { text, people? } save it (a touch or a note, plus a reminder)
 *
 *   POST notifications/act { id, action } a button on one was pressed (done, snooze, text)
 *
 * Texts you tapped Send on, when sending from the Mac is on (model/outbox.ts):
 *   GET  outbox            queued texts past their Undo window
 *   POST outbox/claim      { id } about to send it; false if it was cancelled
 *   POST outbox/result     { id, ok, error? } what Messages said
 */
function authorized(req: Request): boolean {
  const token = process.env.CRM_LOCAL_TOKEN ?? '';
  if (token.length < 32) return false;
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(got);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Run it; a mistake in what was sent comes back as a 400 with the reason. */
function guarded(fn: () => unknown): Response {
  try {
    return Response.json(fn());
  } catch (err) {
    if (err instanceof InputError) return fail(err.message);
    throw err;
  }
}

const notFound = () => new Response('Not found', { status: 404 });
const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

function backupsPayload() {
  const db = getDb();
  const config = backupConfig(db);
  const dirs = [...new Set([config.dir, backupDir()])];
  return {
    config,
    defaultDir: backupDir(),
    ...backupHistory(db),
    files: dirs.flatMap((d) => listBackups(d)).sort((a, b) => (a.at < b.at ? 1 : -1)),
  };
}

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(req: Request, { params }: Ctx) {
  if (!authorized(req)) return notFound();
  const path = (await params).path.join('/');
  switch (path) {
    case 'status':
      return Response.json(systemStatus());
    case 'access': {
      const { urls, tailscale } = await accessUrls();
      return Response.json({ urls: urls.map(({ qr: _qr, ...u }) => u), tailscale });
    }
    case 'backups':
      return Response.json(backupsPayload());
    case 'versions':
      return Response.json(await listVersions());
    case 'sync':
      return Response.json(syncStatus(getDb()));
    case 'photos':
      return Response.json(photosStatus(getDb()));
    case 'comms':
      return Response.json(commsStatus(getDb()));
    case 'notifications':
      return Response.json({
        items: pendingForMac(getDb()).map((n) => ({
          id: n.id,
          kind: n.kind,
          title: n.title,
          body: n.body,
          url: n.url,
          actions: actionsFor(n).map((a) => ({ id: a.action, title: a.title })),
        })),
      });
    case 'outbox':
      return Response.json({ items: outboxForMac(getDb()) });
    default:
      return notFound();
  }
}

export async function POST(req: Request, { params }: Ctx) {
  if (!authorized(req)) return notFound();
  const path = (await params).path.join('/');
  switch (path) {
    case 'tailscale': {
      const error = await enableTailscaleServe();
      return error ? fail(error) : Response.json({ ok: true });
    }
    case 'password/code': {
      const owner = ownerAccount(getDb());
      if (!owner) return fail('There is no account yet. Open the CRM to create one.');
      return Response.json({ code: createShortCode(getDb(), owner.id, 'machine') });
    }
    case 'versions/switch': {
      const { version } = (await req.json().catch(() => ({}))) as { version?: unknown };
      if (typeof version !== 'string') return fail('Send { version }.');
      const result = await switchVersion(version);
      return result.ok ? Response.json(result) : fail(result.error);
    }
    case 'backups/run': {
      const run = await runJob('backup');
      return run.ok ? Response.json(run) : fail(run.error ?? 'The backup failed.', 500);
    }
    case 'notifications/ack': {
      const { ids } = (await req.json().catch(() => ({}))) as { ids?: unknown };
      if (!Array.isArray(ids) || !ids.every((i) => typeof i === 'string')) {
        return fail('Send { ids: [...] }.');
      }
      ackMac(getDb(), ids as string[]);
      return Response.json({ ok: true });
    }
    case 'photos/sync': {
      const body = (await req.json().catch(() => null)) as { people?: unknown } | null;
      return guarded(() => {
        const result = syncPhotos(getDb(), body?.people);
        revalidatePath('/settings/photos');
        revalidatePath('/people/[id]', 'page');
        return result;
      });
    }
    case 'photos/thumb': {
      const body = (await req.json().catch(() => null)) as {
        id?: unknown;
        asset?: unknown;
        jpeg?: unknown;
      } | null;
      if (
        typeof body?.id !== 'string' ||
        typeof body.asset !== 'string' ||
        typeof body.jpeg !== 'string'
      ) {
        return fail('Send { id, asset, jpeg }.');
      }
      return guarded(() => {
        saveThumb(getDb(), body.id as string, body.asset as string, body.jpeg as string);
        revalidatePath('/people/[id]', 'page');
        return { ok: true };
      });
    }
    case 'capture/preview': {
      const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
      return guarded(() => localCapturePreview(getDb(), body?.text));
    }
    case 'capture/save': {
      const body = (await req.json().catch(() => null)) as {
        text?: unknown;
        people?: unknown;
      } | null;
      return guarded(() => {
        const saved = localCaptureSave(getDb(), body?.text, body?.people);
        revalidatePath('/');
        revalidatePath('/review');
        revalidatePath('/people');
        for (const id of saved.personIds) revalidatePath(`/people/${id}`);
        return saved;
      });
    }
    case 'notifications/act': {
      const { id, action } = (await req.json().catch(() => ({}))) as {
        id?: unknown;
        action?: unknown;
      };
      if (typeof id !== 'string' || !['done', 'snooze', 'text'].includes(String(action))) {
        return fail('Send { id, action }.');
      }
      return Response.json(performForNotification(getDb(), id, action as NotifyAction));
    }
    case 'outbox/claim': {
      const { id } = (await req.json().catch(() => ({}))) as { id?: unknown };
      if (typeof id !== 'string') return fail('Send { id }.');
      return Response.json({ ok: claimForMac(getDb(), id) });
    }
    case 'outbox/result': {
      const { id, ok, error } = (await req.json().catch(() => ({}))) as {
        id?: unknown;
        ok?: unknown;
        error?: unknown;
      };
      if (typeof id !== 'string' || typeof ok !== 'boolean') return fail('Send { id, ok }.');
      reportFromMac(getDb(), id, { ok, error: typeof error === 'string' ? error : null });
      return Response.json({ ok: true });
    }
    case 'backups/restore': {
      const { name } = (await req.json().catch(() => ({}))) as { name?: string };
      const found = backupsPayload().files.find((f) => f.name === name);
      if (!found) return fail('That backup isn’t there any more.', 404);
      try {
        const result = await exclusive(() => withJobsStopped(() => restoreFromBackup(found.file)));
        return Response.json({ ok: true, ...result });
      } catch (err) {
        return fail((err as Error).message, 500);
      }
    }
    case 'comms/sync': {
      const body = (await req.json().catch(() => null)) as CommsPayload | null;
      const lists = ['days', 'threads', 'calls', 'captures'] as const;
      if (
        !body ||
        typeof body !== 'object' ||
        lists.some((k) => body[k] && !Array.isArray(body[k]))
      )
        return fail('Send { days, threads, calls, captures }.');
      return Response.json(ingestComms(getDb(), body));
    }
    case 'contacts/sync': {
      const body = (await req.json().catch(() => null)) as {
        contacts?: AppleContact[];
        complete?: boolean;
      } | null;
      if (!body || !Array.isArray(body.contacts)) return fail('Send { contacts: [...] }.');
      const result = syncAppleContacts(getDb(), body.contacts, { complete: !!body.complete });
      return Response.json(result);
    }
    case 'calendar/sync': {
      const body = (await req.json().catch(() => null)) as {
        events?: CalendarEvent[];
        from?: string;
        to?: string;
      } | null;
      if (!body || !Array.isArray(body.events)) return fail('Send { events: [...] }.');
      const day = (v?: string) => {
        const d = v ? new Date(v) : null;
        return d && !Number.isNaN(d.getTime()) ? d : null;
      };
      const db = getDb();
      const result = syncCalendar(db, body.events, { from: day(body.from), to: day(body.to) });
      // "How did it go?" for meetings that just ended, without waiting for the next tick.
      try {
        makeMeetingPings(db, loadNotifySettings(db), new Date());
      } catch (err) {
        console.error('[notify] meeting pings failed:', err);
      }
      return Response.json(result);
    }
    case 'trips/sync': {
      // Upcoming calendar events, for travel mode (see model/network-trips.ts).
      const body = (await req.json().catch(() => null)) as { events?: TripEvent[] } | null;
      if (!body || !Array.isArray(body.events)) return fail('Send { events: [...] }.');
      return Response.json(syncCalendarTrips(getDb(), body.events));
    }
    case 'email/sync': {
      const body = (await req.json().catch(() => null)) as {
        emails?: IncomingEmail[];
        me?: string[];
      } | null;
      if (!body || !Array.isArray(body.emails)) return fail('Send { emails: [...] }.');
      if (body.emails.length > 5000) return fail('Send at most 5,000 emails at a time.');
      const db = getDb();
      const s = getEmailSettings(db);
      const me = [
        ...myAddresses(db),
        ...(Array.isArray(body.me) ? body.me.filter((m) => typeof m === 'string') : []),
      ];
      if (!me.length) return fail('Say which addresses are yours: { me: [...] }.');
      return Response.json(
        ingestEmails(db, body.emails, { me, logTouches: s.logTouches, radar: s.radar }),
      );
    }
    default:
      return notFound();
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  if (!authorized(req)) return notFound();
  if ((await params).path.join('/') !== 'backups') return notFound();
  const body = (await req.json().catch(() => ({}))) as {
    dir?: string | null;
    keep?: number;
    hour?: number;
    enabled?: boolean;
  };
  if (
    body.keep !== undefined &&
    (!Number.isInteger(body.keep) || body.keep < 1 || body.keep > 365)
  ) {
    return fail('Keep between 1 and 365 backups.');
  }
  if (
    body.hour !== undefined &&
    (!Number.isInteger(body.hour) || body.hour < 0 || body.hour > 23)
  ) {
    return fail('Pick an hour from 0 to 23.');
  }
  let dir: string | null | undefined = undefined;
  if (body.dir !== undefined) {
    const raw = body.dir?.trim() || null;
    dir = raw?.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw;
    if (dir && !isAbsolute(dir)) return fail('Pick a folder with a full path.');
    const problem = checkBackupDir(dir ?? backupDir());
    if (problem) return fail(problem);
    if (dir === backupDir()) dir = null;
  }
  saveBackupConfig(getDb(), {
    ...(dir !== undefined ? { dir } : {}),
    ...(body.keep !== undefined ? { keep: body.keep } : {}),
    ...(body.hour !== undefined ? { hour: body.hour } : {}),
    ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
  });
  return Response.json(backupsPayload());
}
