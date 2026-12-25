import { gzipSync } from 'node:zlib';
import { currentUser } from '@/server/session';
import { db } from '@/server/db';
import { nameListJson } from '@/server/model/names';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Names for ⌘K to search on the device. `?v=` is the version the browser
 * already has: 204 when it's still current. Never cached by the browser
 * itself, so signing out can delete the only copy (lib/name-index.ts).
 */
export async function GET(req: Request) {
  const headers = { 'cache-control': 'no-store' };
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401, headers });
  const { version, json } = nameListJson(db());
  const query = new URL(req.url).searchParams;
  if (query.get('v') === version) {
    return new Response(null, { status: 204, headers });
  }
  const body = `{"version":${JSON.stringify(version)},"list":${json}}`;
  // Next neither compresses a route's answer nor lets it say it's compressed,
  // and 5,000 names are 280 KB. So browsers that can unzip it themselves ask.
  if (query.has('gz')) {
    return new Response(new Uint8Array(gzipSync(body)), {
      headers: { ...headers, 'content-type': 'application/gzip' },
    });
  }
  return new Response(body, {
    headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
  });
}
