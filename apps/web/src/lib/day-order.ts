import type { DateOrder } from '@crm/core/shared';

/** The way this browser's region writes dates, for when a file doesn't say. */
export function localDateOrder(): DateOrder {
  const parts = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(2025, 10, 25))
    .map((p) => p.type);
  return parts.indexOf('month') < parts.indexOf('day') ? 'mdy' : 'dmy';
}
