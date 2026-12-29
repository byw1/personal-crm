/**
 * Where the owner lives: how dates and times are written, which day a week
 * starts on, and what a phone number without a country code means.
 *
 * It's one setting for the whole app (Settings → Region & display), so it is
 * kept once per process rather than passed through every call. The server
 * sets it when it opens the database; `RegionProvider` sets the same value in
 * the browser before anything renders. It lives on globalThis because
 * Next.js bundles this package several times over.
 */

/** How day, month and year are ordered. */
export type DateOrder = 'mdy' | 'dmy' | 'ymd';
/** 0 = Sunday, 1 = Monday, 6 = Saturday. */
export type WeekStart = 0 | 1 | 6;

export interface Region {
  /** ISO 3166 code: "US", "GB". */
  country: string;
  /** The country's main language, for writing numbers: "en-GB", "de-DE". */
  locale: string;
  dateOrder: DateOrder;
  hour12: boolean;
  weekStart: WeekStart;
  /** "1", "44": what goes after the + for this country. */
  callingCode: string;
  /** What's dialled before a number inside the country ("0" in the UK), if anything. */
  trunk: string;
}

/** What the app does until a country is picked. */
export const DEFAULT_REGION: Region = {
  country: 'US',
  locale: 'en-US',
  dateOrder: 'mdy',
  hour12: true,
  weekStart: 1,
  callingCode: '1',
  trunk: '1',
};

const KEY = Symbol.for('crm.region');
const store = globalThis as unknown as Record<symbol, Region | undefined>;

export const currentRegion = (): Region => store[KEY] ?? DEFAULT_REGION;

/** Null goes back to the default. */
export function setRegion(region: Region | null): void {
  store[KEY] = region ?? undefined;
}

// ─── Dates and times ──────────────────────────────────────────────────────────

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
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface DateParts {
  year?: number | null;
  /** 1 to 12. */
  month: number;
  day?: number | null;
  /** 0 = Sunday. */
  weekday?: number;
}

export interface DateStyle {
  month?: 'short' | 'long';
  weekday?: 'short' | 'long';
  year?: boolean;
}

/**
 * "Mon, Dec 21, 2026", "Mon, 21 Dec 2026" or "Mon, 2026 Dec 21". Months are
 * always words, so a date can't be misread whatever the order.
 */
export function dayText(p: DateParts, style: DateStyle = {}): string {
  const name = MONTHS[p.month - 1]!;
  const month = style.month === 'long' ? name : name.slice(0, 3);
  const order = currentRegion().dateOrder;
  const monthDay = !p.day ? month : order === 'dmy' ? `${p.day} ${month}` : `${month} ${p.day}`;
  const date = !p.year
    ? monthDay
    : order === 'ymd'
      ? `${p.year} ${monthDay}`
      : order === 'mdy' && p.day
        ? `${monthDay}, ${p.year}`
        : `${monthDay} ${p.year}`;
  if (!style.weekday || p.weekday === undefined) return date;
  const wd = DAYS[p.weekday]!;
  return `${style.weekday === 'long' ? wd : wd.slice(0, 3)}, ${date}`;
}

/** A moment's date in local time: "Dec 21, 2026" (`year: false` for "Dec 21"). */
export function formatDate(at: Date | string | number, style: DateStyle = {}): string {
  const d = new Date(at);
  return dayText(
    {
      year: style.year === false ? null : d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      weekday: d.getDay(),
    },
    style,
  );
}

/** "3:05 PM" or "15:05", in local time or a named time zone (throws on a bad one). */
export function formatTime(at: Date | string | number, timeZone?: string): string {
  const d = new Date(at);
  let h = d.getHours();
  let min = d.getMinutes();
  if (timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(d);
    const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
    h = get('hour');
    min = get('minute');
  }
  const mm = String(min).padStart(2, '0');
  if (!currentRegion().hour12) return `${String(h).padStart(2, '0')}:${mm}`;
  return `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Mon, Dec 21, 3:05 PM". */
export function formatDateTime(at: Date | string | number, style: DateStyle = {}): string {
  return `${formatDate(at, style)}, ${formatTime(at)}`;
}

/** "12,345", "12.345" or "12 345", as the country writes it. */
export const formatCount = (n: number): string => n.toLocaleString(currentRegion().locale);

/** Weekdays in the order a week runs here, for pickers. */
export function weekdaysInOrder(): { value: number; label: string }[] {
  const start = currentRegion().weekStart;
  return DAYS.map((_, i) => (i + start) % 7).map((value) => ({ value, label: DAYS[value]! }));
}

// ─── Phone numbers ────────────────────────────────────────────────────────────

/**
 * What two spellings of one number share: the last 10 digits of its
 * international form. "+33 6 12 34 56 78" and, for someone in France,
 * "06 12 34 56 78" are both 3612345678. Null if too short to trust.
 *
 * Numbers that start with + give the same key in every country. The Mac app's
 * saved conversations are filed under these keys, so that has to stay true.
 */
export function phoneKey(value: string, region: Region = currentRegion()): string | null {
  const v = value.trim();
  const plus = /^(?:tel:)?\s*\+/i.test(v);
  // "+44 (0)20 7946 0958": the 0 is only for dialling inside the country.
  let digits = (plus ? v.replace(/\(0\)/, '') : v).replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (!plus && region.callingCode !== '1') {
    if (digits.startsWith('00')) digits = digits.slice(2);
    else {
      if (region.trunk && digits.startsWith(region.trunk)) {
        digits = digits.slice(region.trunk.length);
      }
      // Ten digits or more already fill the key, with or without the code.
      if (digits.length < 10) digits = region.callingCode + digits;
    }
  }
  return digits.slice(-10);
}
