import { and, apiKeys, enqueueJob, gt, isNull, lte, type Database } from '@crm/db';
import { deviceLabel } from '@crm/core';
import type { NotificationSettings } from '@crm/core/shared';
import { createNotification } from './engine';
import { alertEmail } from './email';
import { appUrl, loadNotifySettings } from './settings';

/** Alerts about the account itself: a new device, a reset password, a key running out. */

const DAY = 86_400_000;
export const KEY_WARNING_DAYS = 7;

/** Tell the owner on every channel they use, quiet hours or not. */
export function securityAlert(
  db: Database,
  a: { title: string; body: string; url: string; dedupeKey?: string },
  now = new Date(),
  opts: { ignoreQuiet?: boolean } = {},
): void {
  const s = loadNotifySettings(db);
  const n = createNotification(db, s, {
    kind: 'security',
    title: a.title,
    body: a.body,
    url: a.url,
    dedupeKey: a.dedupeKey ?? null,
    now,
    ignoreQuiet: opts.ignoreQuiet ?? true,
  });
  if (!n || !s.channels.email) return;
  enqueueJob(
    db,
    'notify:email',
    { notificationId: n.id, message: alertEmail(a, appUrl(db)) },
    { runAt: now },
  );
}

export function newDeviceAlert(
  db: Database,
  d: { userAgent: string | null; address: string | null; method: 'password' | 'passkey' },
  now = new Date(),
): void {
  const from = d.address && d.address !== 'direct' ? ` (${d.address})` : '';
  securityAlert(
    db,
    {
      title: 'New device signed in',
      body: `${deviceLabel(d.userAgent)}${from}, with your ${d.method}. If that wasn’t you, open the CRM and sign it out.`,
      url: '/settings/sign-in',
    },
    now,
  );
}

/** A week before a key stops working, and once when it has. */
export function keyExpiryAlerts(db: Database, s: NotificationSettings, now = new Date()): number {
  const rows = db
    .select()
    .from(apiKeys)
    .where(
      and(
        isNull(apiKeys.revokedAt),
        lte(apiKeys.expiresAt, new Date(now.getTime() + KEY_WARNING_DAYS * DAY)),
        gt(apiKeys.expiresAt, new Date(now.getTime() - 2 * DAY)),
      ),
    )
    .all();
  let made = 0;
  for (const k of rows) {
    const at = k.expiresAt!.getTime();
    const over = at <= now.getTime();
    const days = Math.max(1, Math.ceil((at - now.getTime()) / DAY));
    // A key made for a week or less doesn't need a week's warning.
    if (!over && (k.lifetimeDays ?? 0) <= KEY_WARNING_DAYS) continue;
    const n = createNotification(db, s, {
      kind: 'security',
      title: over
        ? `The key “${k.name}” has expired`
        : `The key “${k.name}” expires in ${days} day${days === 1 ? '' : 's'}`,
      body: over
        ? 'Whatever uses it has stopped working. Renew it to turn it back on.'
        : 'Renew it to keep whatever uses it working.',
      url: '/settings/integrations',
      dedupeKey: `key:${k.id}:${at}:${over ? 'over' : 'soon'}`,
      now,
    });
    if (n) made++;
  }
  return made;
}
