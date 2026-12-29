import { captureTouch } from '@/server/capture';
import { InputError } from '@/server/model/mutations';
import { captureAllowed, readBody, unauthorized } from '../auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Log a touch from the iOS Shortcut. Body: who (a name, email, phone or
 * person id), kind (call, text, meet, video, email, social, other) and note.
 * If "who" could be several people, answers 409 with the names to pick from.
 */
export async function POST(req: Request) {
  const caller = await captureAllowed(req);
  if (!caller) return unauthorized();
  const body = await readBody(req);
  try {
    const res = captureTouch({
      who: body.who ?? body.name ?? '',
      kind: body.kind,
      note: body.note,
      byKey: caller === 'key',
    });
    if (!res.ok) {
      const names = res.candidates.map((c) => c.name);
      return Response.json(
        {
          error: names.length
            ? `More than one match: ${names.join(', ')}. Use the full name.`
            : `Nobody called “${body.who ?? ''}”.`,
          candidates: res.candidates,
        },
        { status: names.length ? 409 : 404 },
      );
    }
    return Response.json({
      ok: true,
      touchId: res.touchId,
      person: res.person,
      message: `Logged with ${res.person.name}.`,
    });
  } catch (err) {
    if (err instanceof InputError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
