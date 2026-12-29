import { currentUser } from '@/server/session';
import { sameOrigin } from '@/server/same-origin';
import { desktopBundle, newSetupCode } from '@/server/platform/desktop';
import { originOf } from '@/server/platform/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The Claude Desktop extension, set up for this CRM (Settings → Claude). Signed-in only. */
export async function POST(req: Request) {
  if (!sameOrigin(req.headers)) return new Response('Not allowed.', { status: 403 });
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const scope = (await req.formData()).get('scope') === 'read' ? 'read' : 'write';
  const body = desktopBundle(originOf(req), newSetupCode(scope));
  return new Response(new Uint8Array(body), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="personal-crm.mcpb"',
      'cache-control': 'no-store',
    },
  });
}
