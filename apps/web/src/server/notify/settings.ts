import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { ensureAppSecret, getSetting, setSetting, type Database } from '@crm/db';
import { normalizeNotificationSettings, type NotificationSettings } from '@crm/core/shared';

/**
 * Notification settings, kept in `app_settings` under `notifications`. The
 * time zone defaults to the server's own (the Mac mini's), which is what you
 * want when the CRM runs at home.
 */
export const SETTINGS_KEY = 'notifications';

export function serverTimeZone(): string {
  return process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function loadNotifySettings(db: Database): NotificationSettings {
  return normalizeNotificationSettings(getSetting(db, SETTINGS_KEY), serverTimeZone());
}

export function saveNotifySettings(db: Database, s: NotificationSettings): void {
  setSetting(db, SETTINGS_KEY, s);
}

// ---- The SMTP password, encrypted with the app secret ---------------------

function key(): Buffer {
  const secret = process.env.APP_SECRET || ensureAppSecret();
  return createHash('sha256').update(`notify-smtp:${secret}`).digest();
}

/** AES-256-GCM, as `v1.<iv>.<tag>.<data>` in base64url. */
export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), data]
    .map((b) => (typeof b === 'string' ? b : b.toString('base64url')))
    .join('.');
}

export function openSecret(sealed: string | null): string | null {
  if (!sealed) return null;
  const [v, iv, tag, data] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !data) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  } catch {
    // The app secret changed; the password has to be entered again.
    return null;
  }
}

/** The address links in emails point at: APP_URL, else the last one the app was opened on. */
export const APP_URL_KEY = 'notify.app_url';

export function appUrl(db: Database): string | null {
  const env = process.env.APP_URL?.replace(/\/+$/, '');
  return env || getSetting<string>(db, APP_URL_KEY) || null;
}

/** When the Mac app last asked for notifications (shown on the settings page). */
export const MAC_SEEN_KEY = 'notify.mac_last_seen';
