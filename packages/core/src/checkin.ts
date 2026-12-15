/**
 * The daily check-in loop: preset cadences for circles, snooze presets for
 * people and reminders, and day arithmetic on `YYYY-MM-DD` strings.
 */

import { parseDay } from './dates.js';

const pad = (n: number) => String(n).padStart(2, '0');
const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** `day` plus `n` days (n may be negative). */
export function addDays(day: string, n: number): string {
  const p = parseDay(day);
  if (!p) throw new Error(`Not a day: ${day}`);
  return fmt(new Date(Date.UTC(p.year, p.month - 1, p.day + n)));
}

/** `day` plus `n` calendar months; Jan 31 + 1 month is Feb 28 (or 29). */
export function addMonths(day: string, n: number): string {
  const p = parseDay(day);
  if (!p) throw new Error(`Not a day: ${day}`);
  const first = new Date(Date.UTC(p.year, p.month - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(p.day, last));
  return fmt(first);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  const x = parseDay(a);
  const y = parseDay(b);
  if (!x || !y) throw new Error('Not a day');
  return Math.round(
    (Date.UTC(y.year, y.month - 1, y.day) - Date.UTC(x.year, x.month - 1, x.day)) / 864e5,
  );
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(day: string): number {
  const p = parseDay(day)!;
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
}

/** Cadences offered wherever one is picked, so circles and people read the same. */
export const CADENCE_PRESETS: { days: number; label: string }[] = [
  { days: 7, label: 'Every week' },
  { days: 14, label: 'Every 2 weeks' },
  { days: 30, label: 'Every month' },
  { days: 60, label: 'Every 2 months' },
  { days: 90, label: 'Every 3 months' },
  { days: 180, label: 'Every 6 months' },
  { days: 365, label: 'Every year' },
];

/** "Every 2 weeks", "Every 45 days", "No check-ins". */
export function cadenceLabel(days: number | null | undefined): string {
  if (!days) return 'No check-ins';
  return CADENCE_PRESETS.find((p) => p.days === days)?.label ?? `Every ${days} days`;
}

export type SnoozeKey = 'tomorrow' | 'weekend' | 'next-week' | 'two-weeks' | 'next-month';

export interface SnoozePreset {
  key: SnoozeKey;
  label: string;
  /** `YYYY-MM-DD`: hidden until the start of this day. */
  until: string;
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** "Mon, Dec 21". */
export function shortDay(day: string): string {
  const p = parseDay(day)!;
  return `${SHORT_DAYS[weekday(day)]}, ${SHORT_MONTHS[p.month - 1]} ${p.day}`;
}

/**
 * Snooze choices from `today`. "Next week" is the coming Monday, so a week
 * of snoozes lands together; "this weekend" only shows Monday to Thursday.
 */
export function snoozePresets(today: string): SnoozePreset[] {
  const wd = weekday(today);
  const toMonday = (8 - wd) % 7 || 7;
  const out: SnoozePreset[] = [{ key: 'tomorrow', label: 'Tomorrow', until: addDays(today, 1) }];
  if (wd >= 1 && wd <= 4) {
    out.push({ key: 'weekend', label: 'This weekend', until: addDays(today, 6 - wd) });
  }
  out.push(
    { key: 'next-week', label: 'Next week', until: addDays(today, toMonday) },
    { key: 'two-weeks', label: 'In 2 weeks', until: addDays(today, 14) },
    { key: 'next-month', label: 'Next month', until: addMonths(today, 1) },
  );
  return out;
}

export function snoozeUntil(key: SnoozeKey, today: string): string {
  const p = snoozePresets(today).find((x) => x.key === key);
  // "This weekend" from Fri–Sun means tomorrow.
  return p?.until ?? addDays(today, 1);
}

/** The next due day of a repeating reminder, after it is done. */
export function nextRepeat(
  dueOn: string,
  repeat: 'none' | 'weekly' | 'monthly' | 'yearly',
  today: string,
): string | null {
  if (repeat === 'none') return null;
  const step = (d: string) =>
    repeat === 'weekly' ? addDays(d, 7) : addMonths(d, repeat === 'monthly' ? 1 : 12);
  // Skip past occurrences missed while it sat overdue.
  let next = step(dueOn);
  while (daysBetween(today, next) <= 0) next = step(next);
  return next;
}
