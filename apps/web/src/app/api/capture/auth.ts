import { checkCaptureKey } from '@/server/capture';
import { captureKeyLimiter, clientKey } from '@/server/rate-limit';
import { sameOrigin } from '@/server/same-origin';
import { currentUser } from '@/server/session';

/**
 * The Shortcut sends its key; a signed-in browser has its session. A browser
 * post must come from this app's own pages (same origin), so another site, or
 * another app on the same machine, can't post into the CRM with your cookie.
 */
export async function captureAllowed(req: Request): Promise<boolean> {
  const auth = req.headers.get('authorization');
  if (auth) {
    const client = clientKey(req.headers);
    if (captureKeyLimiter.retryAfter(client) > 0) return false;
    if (checkCaptureKey(auth)) {
      captureKeyLimiter.succeed(client);
      return true;
    }
    captureKeyLimiter.fail(client);
    return false;
  }
  if (!sameOrigin(req.headers)) return false;
  return !!(await currentUser());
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
