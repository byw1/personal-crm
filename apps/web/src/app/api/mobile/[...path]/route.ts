import { revalidatePath } from 'next/cache';
import { BRAND } from '@crm/brand';
import { addDays, snoozeUntil, todayIn, type SnoozeKey } from '@crm/core/shared';
import { capturePerson, resolvePerson, TOUCH_KINDS } from '@/server/capture';
import { db } from '@/server/db';
import { getPerson } from '@/server/people';
import { captureKeyLimiter, clientKey } from '@/server/rate-limit';
import * as m from '@/server/model/mutations';
import {
  deviceForHeader,
  mobileSnapshot,
  once,
  renameDevice,
  type Device,
} from '@/server/model/mobile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The iPhone app's API (apps/ios). Every call needs
 * `Authorization: Bearer crmd_…`, the device token from pairing on
 * Settings → iPhone. Writes take an optional `clientId`; the same id is only
 * ever run once, so the phone can safely retry what it queued offline.
 *
 *   GET  hello                       who am I, server name and version
 *   POST hello                       { name } the phone's name, shown in Settings
 *   GET  snapshot                    everything the phone keeps for offline use
 *   GET  people/:id                  one person, with their recent timeline
 *   POST people                      { name, email, phone, company, title, link, note, text } (share sheet)
 *   POST touches                     { personId | who, kind, note?, occurredAt?, talkingPointIds? }
 *   POST notes                       { personId, body }
 *   POST people/:id/snooze           { until: YYYY-MM-DD | null } or { preset: tomorrow|next-week|… }
 *   POST reminders/:id/done
 */

type Ctx = { params: Promise<{ path: string[] }> };

const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

function authorize(req: Request): Device | Response {
  const client = clientKey(req.headers);
  const wait = captureKeyLimiter.retryAfter(client);
  if (wait > 0) return fail('Too many tries. Wait a minute and try again.', 429);
  const device = deviceForHeader(db(), req.headers.get('authorization'));
  if (!device) {
    captureKeyLimiter.fail(client);
    return fail('This phone isn’t paired. Pair it again from Settings → iPhone.', 401);
  }
  captureKeyLimiter.succeed(client);
  return device;
}

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = (await req.json()) as unknown;
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

async function handle(fn: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof m.InputError) return fail(err.message);
    throw err;
  }
}

export async function GET(req: Request, { params }: Ctx) {
  const device = authorize(req);
  if (device instanceof Response) return device;
  const path = (await params).path;
  return handle(() => {
    if (path.length === 1 && path[0] === 'hello') {
      return Response.json({ ok: true, app: BRAND.name, device });
    }
    if (path.length === 1 && path[0] === 'snapshot') {
      return Response.json(mobileSnapshot(db(), new Date(), todayIn()), {
        headers: { 'cache-control': 'no-store' },
      });
    }
    if (path.length === 2 && path[0] === 'people') {
      const p = getPerson(path[1]!);
      if (!p || p.person.deletedAt) return fail('Not found.', 404);
      return Response.json({
        id: p.person.id,
        name: p.name,
        contacts: p.contacts.map((c) => ({ kind: c.kind, label: c.label, value: c.value })),
        jobs: p.jobs.map((j) => ({
          company: j.company.name,
          title: j.position.title,
          current: !j.position.endedOn,
        })),
        tags: p.tags.map((t) => t.name),
        reminders: p.reminders.map((r) => ({ id: r.id, title: r.title, dueOn: r.dueOn })),
        notes: p.pinned.map((n) => ({ id: n.id, body: n.body, at: n.createdAt })),
        timeline: p.timeline
          .slice(0, 40)
          .map((t) =>
            t.type === 'touch'
              ? { type: 'touch', id: t.id, at: t.at, kind: t.kind, body: t.body }
              : { type: 'note', id: t.id, at: t.at, kind: null, body: t.body },
          ),
      });
    }
    return fail('Not found.', 404);
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const device = authorize(req);
  if (device instanceof Response) return device;
  const path = (await params).path;
  const b = await body(req);
  const clientId = str(b.clientId);
  const d = db();
  const res = await handle(() => {
    const key = path.join('/');
    if (key === 'hello') {
      renameDevice(d, device.id, str(b.name));
      return Response.json({ ok: true });
    }
    if (key === 'people') {
      const res = once(d, clientId, () =>
        capturePerson({
          name: str(b.name),
          email: str(b.email),
          phone: str(b.phone),
          company: str(b.company),
          title: str(b.title),
          link: str(b.link),
          note: str(b.note),
          text: str(b.text),
        }),
      );
      return Response.json(
        { ok: true, ...res, message: res.created ? `Added ${res.name}.` : `Updated ${res.name}.` },
        { status: res.created ? 201 : 200 },
      );
    }
    if (key === 'touches') {
      let personId = str(b.personId);
      let name = '';
      if (!personId) {
        const found = resolvePerson(str(b.who));
        if (!('id' in found)) {
          const names = found.candidates.map((c) => c.name);
          return Response.json(
            {
              error: names.length
                ? `More than one match: ${names.join(', ')}.`
                : `Nobody called “${str(b.who)}”.`,
              candidates: found.candidates,
            },
            { status: names.length ? 409 : 404 },
          );
        }
        personId = found.id;
        name = found.name;
      }
      const kindIn = str(b.kind).toLowerCase();
      const kind = (TOUCH_KINDS as readonly string[]).includes(kindIn)
        ? (kindIn as m.TouchKind)
        : 'other';
      const at = str(b.occurredAt) ? new Date(str(b.occurredAt)) : undefined;
      if (at && Number.isNaN(at.getTime())) return fail('That time doesn’t look right.');
      const ids = Array.isArray(b.talkingPointIds) ? b.talkingPointIds.map(str) : undefined;
      const touchId = once(d, clientId, () =>
        m.logTouch(d, {
          personIds: [personId],
          kind,
          occurredAt: at,
          body: str(b.note) || null,
          talkingPointIds: ids,
        }),
      );
      return Response.json({ ok: true, touchId, personId, name });
    }
    if (key === 'notes') {
      const personId = str(b.personId);
      if (!personId) return fail('Pick who the note is about.');
      const noteId = once(d, clientId, () => m.createNote(d, { personId, body: str(b.body) }));
      return Response.json({ ok: true, noteId });
    }
    if (path.length === 3 && path[0] === 'people' && path[2] === 'snooze') {
      const personId = path[1]!;
      const today = todayIn();
      const preset = str(b.preset) as SnoozeKey;
      const until =
        b.until === null
          ? null
          : str(b.until) || (preset ? snoozeUntil(preset, today) : addDays(today, 7));
      once(d, clientId, () => m.snoozePerson(d, personId, until));
      return Response.json({ ok: true, until });
    }
    if (path.length === 3 && path[0] === 'reminders' && path[2] === 'done') {
      const next = once(d, clientId, () => m.completeReminder(d, path[1]!, todayIn()));
      return Response.json({ ok: true, next });
    }
    return fail('Not found.', 404);
  });
  // The web app's Today, People and person pages show what the phone just changed.
  if (res.ok && path[0] !== 'hello') {
    revalidatePath('/');
    revalidatePath('/review');
    revalidatePath('/people', 'layout');
  }
  return res;
}
