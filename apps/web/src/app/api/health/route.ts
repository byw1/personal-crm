import { BRAND } from '@crm/brand';
import { APP_VERSION, getDb, upgradeStatus } from '@crm/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Health and version, without auth. Used by Docker health checks, the Mac mini
 * service, and (later) the Comms connector's version handshake.
 *
 * 200 when the database opens; 503 when it doesn't. `database.state` is
 * `behind` when this build's migrations didn't run, `ahead` when a newer
 * release upgraded the database.
 */
export async function GET() {
  const base = {
    service: BRAND.slug,
    name: BRAND.name,
    version: APP_VERSION,
    // The release's git commit, set by the Mac mini supervisor; updates check it.
    commit: process.env.CRM_COMMIT || null,
    ts: Date.now(),
  };
  try {
    const database = upgradeStatus(getDb());
    return Response.json({ status: 'ok', ...base, database });
  } catch (err) {
    return Response.json(
      { status: 'error', ...base, error: `Database unreachable: ${(err as Error).message}` },
      { status: 503 },
    );
  }
}
