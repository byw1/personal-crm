import { getDb } from '@crm/db';
import { performToken } from '@/server/notify/act';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A button on a notification or in the digest email was pressed:
 * `{ token }`. The token itself is the permission (signed, one action, one
 * person or reminder, 7 days, once), so this works from a phone's lock
 * screen without a session. See server/notify/act.ts.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === 'string' ? body.token : '';
  if (!token) return Response.json({ ok: false, message: 'Missing token.' }, { status: 400 });
  const res = performToken(getDb(), token);
  return Response.json(res, { status: res.ok ? 200 : 400 });
}
