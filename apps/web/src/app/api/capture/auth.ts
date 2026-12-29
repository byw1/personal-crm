import { checkCaptureKey } from '@/server/capture';
import { db } from '@/server/db';
import { logSecurity } from '@/server/model/security-log';
import { captureKeyLimiter, clientKey } from '@/server/rate-limit';
import { sameOrigin } from '@/server/same-origin';
import { currentUser } from '@/server/session';

/**
 * The Shortcut sends its key; a signed-in browser has its session. A browser
 * post must come from this app's own pages (same origin), so another site, or
 * another app on the same machine, can't post into the CRM with your cookie.
 * Says which it was: a key never gets to know about private people.
 */
export async function captureAllowed(req: Request): Promise<'key' | 'session' | null> {
  const auth = req.headers.get('authorization');
  if (auth) {
    const client = clientKey(req.headers);
    const from = { address: client, userAgent: req.headers.get('user-agent') };
    if (captureKeyLimiter.retryAfter(client) > 0) return null;
    if (checkCaptureKey(auth)) {
      captureKeyLimiter.succeed(client);
      logSecurity(db(), { kind: 'key_used', detail: 'Capture key', keyId: 'capture', ...from });
      return 'key';
    }
    captureKeyLimiter.fail(client);
    logSecurity(db(), { kind: 'key_refused', detail: 'Wrong capture key', ...from });
    return null;
  }
  if (!sameOrigin(req.headers)) return null;
  return (await currentUser()) ? 'session' : null;
}

/** JSON or a form post, as an object of strings. */
export async function readBody(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get('content-type') ?? '';
  try {
    if (type.includes('application/json')) {
      const body = (await req.json()) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(body ?? {}).map(([k, v]) => [
          k,
          typeof v === 'string' ? v : v == null ? '' : String(v),
        ]),
      );
    }
    const form = await req.formData();
    return Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  } catch {
    return {};
  }
}

export const unauthorized = () =>
  Response.json(
    { error: 'Missing or wrong key. Make a new one under Import & export → Capture.' },
    { status: 401 },
  );
