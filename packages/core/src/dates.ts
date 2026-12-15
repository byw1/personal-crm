/**
 * Calendar days without times: birthdays, "met in 2019", due dates. Kept as
 * `YYYY-MM-DD` (or `YYYY-MM`, `YYYY`) so nothing shifts with a time zone.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** Today in a time zone, as `YYYY-MM-DD`. */
export function todayIn(timeZone?: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts; // en-CA formats as YYYY-MM-DD
}

export function parseDay(day: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y: number, m: number) =>
  [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;

/** Is month/day a real calendar day (Feb 29 allowed)? */
export function isValidMonthDay(month: number, day: number, year?: number | null): boolean {
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1) return false;
  return day <= daysInMonth(year ?? 2000, month);
}

const toUtc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);

/**
 * The next time a yearly date comes round, on or after `today`. Feb 29 falls
 * on Feb 28 in other years.
 */
export function nextOccurrence(
  month: number,
  day: number,
  today: string,
): { date: string; daysAway: number; year: number } {
  const t = parseDay(today)!;
  const on = (y: number) => {
    const d = Math.min(day, daysInMonth(y, month));
    return { y, d };
  };
  let { y, d } = on(t.year);
  if (toUtc(y, month, d) < toUtc(t.year, t.month, t.day)) ({ y, d } = on(t.year + 1));
  const daysAway = Math.round((toUtc(y, month, d) - toUtc(t.year, t.month, t.day)) / 86_400_000);
  return { date: `${y}-${pad(month)}-${pad(d)}`, daysAway, year: y };
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "March 4", "March 4, 1990". */
export function formatMonthDay(month: number, day: number, year?: number | null): string {
  const base = `${MONTHS[month - 1]} ${day}`;
  return year ? `${base}, ${year}` : base;
}

/** "today", "tomorrow", "in 5 days", "in 3 weeks". */
export function formatDaysAway(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days < 14) return `in ${days} days`;
  if (days < 60) return `in ${Math.round(days / 7)} weeks`;
  return `in ${Math.round(days / 30)} months`;
}

/** Accepts `2019`, `2019-06` or `2019-06-14`; returns the normalized form or null. */
export function parsePartialDate(input: string | null | undefined): string | null {
  const v = (input ?? '').trim();
  if (!v) return null;
  const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(v);
  if (!m) return null;
  const y = Number(m[1]);
  if (!m[2]) return String(y);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  if (!m[3]) return `${y}-${pad(mo)}`;
  const d = Number(m[3]);
  if (!isValidMonthDay(mo, d, y)) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** "2019", "June 2019", "June 14, 2019". */
export function formatPartialDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  if (!y) return null;
  if (!m) return String(y);
  if (!d) return `${MONTHS[m - 1]} ${y}`;
  return formatMonthDay(m, d, y);
}

/** How old someone turns on a date, if the birth year is known. */
export function ageOn(birthYear: number | null | undefined, onYear: number): number | null {
  return birthYear ? onYear - birthYear : null;
}

/** "3 days ago", "2 months ago", relative to now, for timelines. */
export function timeAgo(when: Date, now = new Date()): string {
  const s = Math.round((now.getTime() - when.getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.round(d / 7)} weeks ago`;
  if (d < 365) return `${Math.round(d / 30)} months ago`;
  const y = Math.round(d / 365);
  return y === 1 ? 'a year ago' : `${y} years ago`;
}
