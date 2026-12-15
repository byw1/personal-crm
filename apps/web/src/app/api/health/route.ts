import { BRAND } from '@crm/brand';
import { APP_VERSION, getDb, upgradeStatus } from '@crm/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Health and version, without auth. Used by Docker and Railway health checks,
 * the Mac app, and (later) the Comms connector's version handshake.
 *
 * 200 when the database answers; 503 when it doesn't. `database.state` is
 * `behind` when this build's migrations didn't run, `ahead` when a newer
 * release upgraded the database.
 */
export async function GET() {
  const base = { service: BRAND.slug, name: BRAND.name, version: APP_VERSION, ts: Date.now() };
  try {
    const database = await upgradeStatus(getDb());
    return Response.json({ status: 'ok', ...base, database });
  } catch (err) {
    return Response.json(
      { status: 'error', ...base, error: `Database unreachable: ${(err as Error).message}` },
      { status: 503 },
    );
  }
}
