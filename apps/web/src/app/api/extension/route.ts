import { currentUser } from '@/server/session';
import { EXTENSION_FILES } from '@/server/platform/extension-files';
import { zip } from '@/server/platform/zip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The browser extension as a zip (Settings → Integrations). Signed-in only. */
export async function GET() {
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const body = zip(
    EXTENSION_FILES.map(([path, b64]) => [
      `personal-crm-extension/${path}`,
      Buffer.from(b64, 'base64'),
    ]),
  );
  return new Response(new Uint8Array(body), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="personal-crm-extension.zip"',
      'cache-control': 'no-store',
    },
  });
}
