import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { DEMO_COOKIE, DEMO_HEADER, isDemo, users } from '@crm/db';
import { db } from '@/server/db';
import { loadSampleWorkspace } from '@/server/model/sample';
import { createSession, isHttps } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Fill a visitor's new sandbox and sign them in. The demo server has already
 * made the (empty) database, runs this inside it, and says which one it is in
 * a header it never accepts from outside. On a normal install this is a 404.
 */
export async function POST(req: Request) {
  const box = isDemo() ? req.headers.get(DEMO_HEADER) : null;
  if (!box) return new Response('Not found', { status: 404 });
  const owner = db()
    .insert(users)
    .values({
      name: 'Alex Demo',
      email: 'alex@example.com',
      // Not a hash of anything, so no password signs in.
      passwordHash: `demo:${randomBytes(16).toString('hex')}`,
      role: 'owner',
    })
    .returning({ id: users.id })
    .get();
  loadSampleWorkspace(db());
  await createSession(owner.id, { remember: false });
  (await cookies()).set(DEMO_COOKIE, box, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttps(),
    path: '/',
  });
  return new Response(null, { status: 303, headers: { location: '/?tour=1' } });
}
