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
  if (new URL(req.url).searchParams.get('v') === version) {
    return new Response(null, { status: 204, headers });
  }
  const body = `{"version":${JSON.stringify(version)},"list":${json}}`;
  const type = { ...headers, 'content-type': 'application/json; charset=utf-8' };
  // Next doesn't compress this one itself; 5,000 names are 280 KB without it.
  if (!/\bgzip\b/.test(req.headers.get('accept-encoding') ?? '')) {
    return new Response(body, { headers: type });
  }
  return new Response(new Uint8Array(gzipSync(body)), {
    headers: { ...type, 'content-encoding': 'gzip', vary: 'accept-encoding' },
  });
}
