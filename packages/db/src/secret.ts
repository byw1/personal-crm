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
 */
export function ensureAppSecret(): string {
  const db = getDb();
  const read = () =>
    db.select().from(appSettings).where(eq(appSettings.key, SECRET_KEY)).get()?.value;
  const existing = read();
  if (typeof existing === 'string' && existing.length >= 16) return existing;

  const secret = randomBytes(48).toString('base64url');
  db.insert(appSettings).values({ key: SECRET_KEY, value: secret }).onConflictDoNothing().run();
  const row = read();
  return typeof row === 'string' ? row : secret;
}
