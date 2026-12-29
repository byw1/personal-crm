import { currentRegion } from './region.js';

/**
 * Dates as other apps and spreadsheets write them. `03/04/2025` is March in
 * the US and April almost everywhere else, so the order is worked out from
 * the whole column (a 13 or higher can only be a day) and asked when nothing
 * in it says.
 */
export type DayOrder = 'mdy' | 'dmy';

/** How this country writes `03/04`, for when a file doesn't say. */
export const dayOrderHere = (): DayOrder => (currentRegion().dateOrder === 'dmy' ? 'dmy' : 'mdy');

const MONTH_NAMES = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

const pad = (n: number) => String(n).padStart(2, '0');
export const fullYear = (y: number) => (y >= 100 ? y : y < 70 ? 2000 + y : 1900 + y);

/** `YYYY-MM-DD` if that day exists. */
export function isoDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || y < 1800 || y > 2200) return null;
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** The first two numbers of a `1/2/2025`-shaped date, or null. */
function pair(raw: string): [number, number] | null {
  const m = raw.trim().match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?(?!\d)/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * Which way round a column's dates are, or null when every one works both
 * ways. Pass values in file order: if one reading runs forwards in time and
 * the other jumps about, that settles it (`sorted`, for chat logs).
 */
export function guessDateOrder(
  values: Iterable<string>,
  opts: { sorted?: boolean } = {},
): DayOrder | null {
  let mdy = 0;
  let dmy = 0;
  const seen: string[] = [];
  for (const v of values) {
    const p = pair(v);
    if (!p) continue;
    if (p[0] > 12 && p[1] <= 12) dmy++;
    else if (p[1] > 12 && p[0] <= 12) mdy++;
    seen.push(v);
  }
  if (mdy !== dmy) return mdy > dmy ? 'mdy' : 'dmy';
  if (!opts.sorted || mdy) return null;
  const jumps = (order: DayOrder) => {
    let n = 0;
    let last = '';
    for (const v of seen) {
      const day = parseAnyDay(v, order);
      if (!day) continue;
      if (day < last) n++;
      last = day;
    }
    return n;
  };
  const a = jumps('mdy');
  const b = jumps('dmy');
  return a === b ? null : a < b ? 'mdy' : 'dmy';
}

/** A day in any common spelling as `YYYY-MM-DD`. A time after it is ignored. */
export function parseAnyDay(raw: string, order: DayOrder): string | null {
  const v = raw.trim();
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = v.match(/^(\d{4})(\d{2})(\d{2})$/)))
    return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/))) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const y = fullYear(Number(m[3]));
    return order === 'mdy' ? isoDate(y, a, b) : isoDate(y, b, a);
  }
  const month = (s: string) => MONTH_NAMES.indexOf(s.slice(0, 3).toLowerCase()) + 1;
  // 15 Mar 2021, 15-Mar-21
  if (
    (m = v.match(
      /^(?:[A-Za-z]+,?\s+)?(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{4}|\d{2})(?!\d)/,
    ))
  )
    return isoDate(fullYear(Number(m[3])), month(m[2]!), Number(m[1]));
  // March 15, 2021
  if (
    (m = v.match(
      /^(?:[A-Za-z]+,\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/,
    ))
  )
    return isoDate(Number(m[3]), month(m[1]!), Number(m[2]));
  return null;
}

/** The time in a date cell as `HH:MM`, or null when it's only a day. */
export function parseTimeOfDay(raw: string): string | null {
  const m = raw.match(/(?:^|[\sT])(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap])?\.?\s?m?/i);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  return h < 24 && Number(m[2]) < 60 ? `${pad(h)}:${m[2]}` : null;
}
