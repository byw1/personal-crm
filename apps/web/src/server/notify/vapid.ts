import { generateVAPIDKeys } from 'web-push';
import { BRAND } from '@crm/brand';
import { eq, getSetting, setSetting, users, type Database } from '@crm/db';

/**
 * The server's VAPID key pair, which identifies it to the push services
 * (Apple, Google, Mozilla). Made once and kept; changing it would cut off
 * every phone that has signed up.
 */
const KEY = 'push.vapid';

export interface Vapid {
  publicKey: string;
  privateKey: string;
}

export function vapidKeys(db: Database): Vapid {
  const existing = getSetting<Vapid>(db, KEY);
  if (existing?.publicKey && existing.privateKey) return existing;
  const keys = generateVAPIDKeys();
  setSetting(db, KEY, keys);
  return getSetting<Vapid>(db, KEY) ?? keys;
}

/** Who the push services can contact about this server: the owner's email. */
export function vapidSubject(db: Database): string {
  const owner = db.select({ email: users.email }).from(users).where(eq(users.role, 'owner')).get();
  return owner?.email ? `mailto:${owner.email}` : `https://github.com/${BRAND.repo}`;
}
