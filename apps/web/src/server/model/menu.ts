import { getSetting, setSetting, type Database } from '@crm/db';
import { cleanMenu } from '@/lib/menu';

/** The pinned menu sections (Settings → Menu), stored under one app_settings key. */
const KEY = 'nav.menu';

export function menuSetting(db: Database): string[] {
  return cleanMenu(getSetting<unknown>(db, KEY));
}

export function saveMenu(db: Database, menu: unknown): string[] {
  const next = cleanMenu(menu);
  setSetting(db, KEY, next);
  return next;
}
