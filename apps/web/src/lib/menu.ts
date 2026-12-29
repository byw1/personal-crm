import { NAV_ITEMS, type NavItem } from '@/components/nav-items';

/**
 * Which sections are pinned to the menu, in order. Everything else is under
 * More. One list serves both screens: a computer shows as many as fit, a phone
 * shows the first three as tabs. Safe to import from client components.
 */

export const DEFAULT_MENU = ['/', '/people', '/lists', '/companies'];
export const MAX_PINNED = 8;
export const PHONE_TABS = 3;

/** Keep known sections, once each, up to the limit. Anything unusable gives the default. */
export function cleanMenu(input: unknown): string[] {
  if (!Array.isArray(input)) return DEFAULT_MENU;
  const known = new Set(NAV_ITEMS.map((n) => n.href));
  const out = [...new Set(input)].filter((h): h is string => typeof h === 'string' && known.has(h));
  return out.length ? out.slice(0, MAX_PINNED) : DEFAULT_MENU;
}

export function pinnedItems(menu: string[]): NavItem[] {
  return menu.flatMap((href) => NAV_ITEMS.find((n) => n.href === href) ?? []);
}

/** Move one entry to another position. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item!);
  return next;
}
