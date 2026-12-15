import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getDb } from './client.js';
import { appSettings } from './schema/index.js';

const SECRET_KEY = 'app_secret';

/**
 * The instance's secret (session signing, encrypting stored credentials),
 * generated and stored on first boot so nobody has to set one. An explicit
 * APP_SECRET environment variable still wins, for people who want the key
 * kept out of the database.
 *
 * Race-safe across concurrent boots: insert-if-absent, then re-read.
 */
export async function ensureAppSecret(): Promise<string> {
  const db = getDb();
  const existing = await db.query.appSettings.findFirst({ where: eq(appSettings.key, SECRET_KEY) });
  if (typeof existing?.value === 'string' && existing.value.length >= 16) return existing.value;

  const secret = randomBytes(48).toString('base64url');
  await db.insert(appSettings).values({ key: SECRET_KEY, value: secret }).onConflictDoNothing();
  const row = await db.query.appSettings.findFirst({ where: eq(appSettings.key, SECRET_KEY) });
  return typeof row?.value === 'string' ? row.value : secret;
}
