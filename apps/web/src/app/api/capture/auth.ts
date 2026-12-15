import { checkCaptureKey } from '@/server/capture';
import { currentUser } from '@/server/session';

/** The Shortcut sends its key; a signed-in browser has its session. */
export async function captureAllowed(req: Request): Promise<boolean> {
  if (checkCaptureKey(req.headers.get('authorization'))) return true;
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
