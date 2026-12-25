import { NextResponse, type NextRequest } from 'next/server';

/**
 * Only runs for requests that came in from the public internet through
 * Tailscale Funnel (see server/platform/web-access.ts); everything on your
 * own network skips it. Those may reach Claude's few addresses and nothing
 * else: no pages, no sign-in, no other API.
 */
const OPEN = new Set([
  '/api/mcp',
  '/api/oauth/register',
  '/api/oauth/token',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/api/mcp',
  '/.well-known/oauth-authorization-server',
]);

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (OPEN.has(path)) return NextResponse.next();
  const text =
    path === '/connect/authorize'
      ? 'Approve this on a device signed in to your Tailscale network (your computer, or your phone with Tailscale on). Then try again.'
      : 'Not found';
  return new NextResponse(text, {
    status: path === '/connect/authorize' ? 403 : 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export const config = {
  matcher: [{ source: '/:path*', has: [{ type: 'header', key: 'tailscale-funnel-request' }] }],
};
