import { db } from '@/server/db';
import { InputError } from '@/server/model/mutations';
import { queueTranscript, type TranscriptIn } from '@/server/model/debrief';
import { makeMeetingPings } from '@/server/notify/engine';
import { loadNotifySettings } from '@/server/notify/settings';
import { isVisiblePerson } from '@/server/platform/private';
import { captureAllowed, unauthorized } from '../auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 2_000_000;

/**
 * Send meeting notes or a transcript in from Zapier, n8n, a Shortcut or
 * Granola's export. Same key as the other capture routes.
 *
 * JSON: { text, title?, start?, id?, from?, attendees?: [{ name?, email? } | "Name"] }
 * or a text/plain body with ?title=&start=&id=&from= in the address.
 *
 * Nothing is filed yet: it waits under "How did it go?" on Today (and as a
 * notification) until you sort it, so you check who gets what.
 */
export async function POST(req: Request) {
  const caller = await captureAllowed(req);
  if (!caller) return unauthorized();
  const length = Number(req.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) {
    return Response.json({ error: 'That’s too big. Send under 2 MB of text.' }, { status: 413 });
  }
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return Response.json({ error: 'Couldn’t read the body.' }, { status: 400 });
  }
  if (raw.length > MAX_BYTES) {
    return Response.json({ error: 'That’s too big. Send under 2 MB of text.' }, { status: 413 });
  }
  const url = new URL(req.url);
  const type = req.headers.get('content-type') ?? '';
  let input: TranscriptIn;
  if (type.includes('application/json')) {
    let body: Record<string, unknown>;
    try {
      body = (JSON.parse(raw) ?? {}) as Record<string, unknown>;
    } catch {
      return Response.json({ error: 'That isn’t valid JSON.' }, { status: 400 });
    }
    const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? null : String(v));
    input = {
      text: str(body.text ?? body.transcript ?? body.notes ?? body.summary) ?? '',
      title: str(body.title),
      start: str(body.start ?? body.date),
      id: str(body.id),
      from: str(body.from ?? body.source),
      attendees: Array.isArray(body.attendees)
        ? (body.attendees as TranscriptIn['attendees'])
        : typeof body.attendees === 'string'
          ? body.attendees.split(',').map((s) => s.trim())
          : null,
    };
  } else {
    input = {
      text: raw,
      title: url.searchParams.get('title'),
      start: url.searchParams.get('start'),
      id: url.searchParams.get('id'),
      from: url.searchParams.get('from'),
      attendees:
        url.searchParams
          .get('attendees')
          ?.split(',')
          .map((s) => s.trim()) ?? null,
    };
  }
  try {
    const d = db();
    const res = queueTranscript(d, input);
    try {
      makeMeetingPings(d, loadNotifySettings(d), new Date());
    } catch (err) {
      console.error('[notify] transcript ping failed:', err);
    }
    const matched =
      caller === 'key' ? res.people.filter((p) => isVisiblePerson(d, p.id)) : res.people;
    return Response.json({
      ok: true,
      id: res.id,
      updated: res.updated,
      people: matched,
      url: `/debrief?meeting=${res.id}`,
      message: matched.length
        ? `Got it. Matched ${matched.map((p) => p.name).join(', ')}. Open the CRM to sort it.`
        : 'Got it. Open the CRM to sort it.',
    });
  } catch (err) {
    if (err instanceof InputError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
