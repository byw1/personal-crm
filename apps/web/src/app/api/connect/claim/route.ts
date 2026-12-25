import { getDb } from '@crm/db';
import { claimSetupCode } from '@/server/platform/desktop';
import { readJson } from '@/server/platform/http';
import { apiKeyLimiter, clientKey } from '@/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The Claude Desktop extension swaps its one-time setup code for a key. */
export async function POST(req: Request) {
  const client = clientKey(req.headers);
  if (apiKeyLimiter.retryAfter(client) > 0) {
    return Response.json({ error: 'Too many tries. Try again later.' }, { status: 429 });
  }
  const code = (await readJson(req))?.code;
  const key = typeof code === 'string' ? claimSetupCode(getDb(), code) : null;
  if (!key) {
    apiKeyLimiter.fail(client);
    return Response.json({ error: 'That setup code ran out or was used.' }, { status: 401 });
  }
  return Response.json({ key }, { headers: { 'cache-control': 'no-store' } });
}
