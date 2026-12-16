import { db } from '@/server/db';
import { readThumb } from '@/server/model/photos';
import { currentUser } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `?id=<Photos person id>`: the small copy of the newest photo of someone
 * linked from Apple Photos (saved by the Mac app). Signed in only, and only
 * for faces linked to a person.
 */
export async function GET(req: Request) {
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const id = new URL(req.url).searchParams.get('id') ?? '';
  const bytes = id ? readThumb(db(), id) : null;
  if (!bytes) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': 'image/jpeg',
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  });
}
