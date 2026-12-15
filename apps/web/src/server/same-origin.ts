/**
 * Did this request come from one of the app's own pages? Browsers send
 * `Origin` on every POST (and `Sec-Fetch-Site` in all current ones), so a
 * post from another site or another port on the same machine is refused.
 * Server actions get the same check from Next.js; this is for route handlers
 * that accept a session cookie.
 */
export function sameOrigin(h: Headers): boolean {
  const site = h.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = h.get('origin');
  if (!origin) return true; // Not a browser (curl, the Shortcut) or a same-origin GET.
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = h.get('x-forwarded-host')?.split(',')[0]?.trim() || h.get('host');
  return !!host && originHost === host;
}
