import { capturePerson } from '@/server/capture';
import { InputError } from '@/server/model/mutations';
import { captureAllowed, readBody, unauthorized } from '../auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Add someone from the iOS Shortcut (or anything with the capture key).
 * Body (JSON or form): name, email, phone, company, title, link, note, and/or
 * text (a pasted signature or shared page, read for whatever's missing).
 * Someone you already have (same email, phone or profile) is filled in, not copied.
 */
export async function POST(req: Request) {
  const caller = await captureAllowed(req);
  if (!caller) return unauthorized();
  const body = await readBody(req);
  try {
    const res = capturePerson({ ...body, byKey: caller === 'key' });
    const url = new URL(`/people/${res.id}`, req.url).toString();
    return Response.json(
      { ...res, url, message: res.created ? `Added ${res.name}.` : `Updated ${res.name}.` },
      { status: res.created ? 201 : 200 },
    );
  } catch (err) {
    if (err instanceof InputError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
