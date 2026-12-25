import { handleCommsRequest } from '@/server/comms/handler';
import { appSecret } from '@/server/secret-box';
import { appUrl } from '@/server/notify/settings';
import { db } from '@/server/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Comms installs the CRM as an app by this URL. GET is the manifest (public,
 * nothing private in it); POST must carry a Comms-Signature made with the
 * secret pasted in Settings → Comms. See docs/comms.md.
 */
function handle(req: Request) {
  const d = db();
  return handleCommsRequest(req, {
    db: d,
    appSecret: appSecret(),
    baseUrl: appUrl(d) ?? new URL(req.url).origin,
  });
}

export const GET = handle;
export const POST = handle;
