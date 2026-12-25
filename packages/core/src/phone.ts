/**
 * Countries and phone number formats, from libphonenumber and the server's
 * own language data. Server only (not in shared.ts): the tables are large.
 */
import {
  Metadata,
  getCountries,
  getCountryCallingCode,
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
} from 'libphonenumber-js/min';
import { currentRegion, phoneKey, type DateOrder, type Region, type WeekStart } from './region.js';

// ─── Countries ────────────────────────────────────────────────────────────────

export const isCountry = (code: string): boolean => isSupportedCountry(code);

/** Every country, by name. */
export function countryList(): { code: string; name: string }[] {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return getCountries()
    .map((code) => ({ code: code as string, name: names.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** The country's main language there, as a locale: "GB" → en-GB. */
function localeOf(country: string): string {
  const { language } = new Intl.Locale(`und-${country}`).maximize();
  return `${language}-${country}-u-ca-gregory-nu-latn`;
}

/** What's usual in a country. Null for a code that isn't one. */
export function regionFor(country: string): Region | null {
  const code = country.toUpperCase();
  if (!isSupportedCountry(code)) return null;
  const locale = localeOf(code);
  const order = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' })
    .formatToParts(new Date(2026, 0, 15))
    .map((p) => p.type)
    .filter((t) => t === 'day' || t === 'month' || t === 'year')
    .map((t) => t[0])
    .join('');
  const { hour12 } = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions();
  const loc = new Intl.Locale(locale) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number };
    weekInfo?: { firstDay: number };
  };
  const first = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay ?? 1; // 7 = Sunday
  // The library has this but its types leave it out.
  const meta = new Metadata() as unknown as {
    selectNumberingPlan(country: string): void;
    numberingPlan: { nationalPrefix(): string | 0 | undefined };
  };
  meta.selectNumberingPlan(code);
  return {
    country: code,
    dateOrder: (['mdy', 'dmy', 'ymd'].includes(order) ? order : 'dmy') as DateOrder,
    hour12: hour12 ?? false,
    weekStart: (first === 7 ? 0 : first === 6 ? 6 : 1) as WeekStart,
    callingCode: getCountryCallingCode(code),
    trunk: meta.numberingPlan.nationalPrefix() || '',
  };
}

/** The country in a browser's Accept-Language header ("en-GB,en;q=0.9" → "GB"). */
export function countryFromLanguages(header: string | null | undefined): string | null {
  for (const part of (header ?? '').split(',')) {
    const code = /^[a-z]{2,3}(?:-[a-z]{4})?-([a-z]{2})\b/i.exec(part.trim())?.[1]?.toUpperCase();
    if (code && isSupportedCountry(code)) return code;
  }
  return null;
}

/** "12,345", "12.345" or "12 345", as the country writes it. */
export function formatCount(n: number): string {
  return n.toLocaleString(localeOf(currentRegion().country));
}

// ─── Phone numbers ────────────────────────────────────────────────────────────

/**
 * One way of writing each number: the country's own format at home
 * ("(415) 555-0123" in the US, "020 7946 0958" in the UK) and the
 * international one for everywhere else ("+44 20 7946 0958"). Null when
 * there's nothing to change. Anything with an extension or letters, or that
 * isn't a real number, keeps its digits.
 */
export function tidyPhone(value: string): string | null {
  const v = value.trim();
  if (!v || /[a-z]/i.test(v) || /[#;,]/.test(v)) return v !== value ? v : null;
  const region = currentRegion();
  const out = (region.callingCode === '1' ? northAmerican(v) : null) ?? formatted(v, region);
  // Never at the cost of matching: the tidied number must still be the same person's.
  if (out && phoneKey(out, region) === phoneKey(v, region)) return out !== value ? out : null;
  const spaced = v.replace(/\s+/g, ' ');
  return spaced !== value ? spaced : null;
}

/** For showing a number: tidied if it can be, as typed if not. */
export const formatPhone = (value: string): string => tidyPhone(value) ?? value;

function northAmerican(v: string): string | null {
  const plus = v.startsWith('+');
  const digits = v.replace(/\D/g, '');
  let n: string | null = null;
  if (!plus && digits.length === 10) n = digits;
  else if (
    digits.length === 11 &&
    digits.startsWith('1') &&
    (plus || /^1\D/.test(v) || /^1\d{10}$/.test(v))
  )
    n = digits.slice(1);
  return n && /^[2-9]\d{2}[2-9]\d{6}$/.test(n)
    ? `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`
    : null;
}

function formatted(v: string, region: Region): string | null {
  const p = parsePhoneNumberFromString(v, region.country as CountryCode);
  if (!p?.isValid() || p.ext) return null;
  // In North America only the strict check above may drop the +1.
  return p.countryCallingCode === region.callingCode && region.callingCode !== '1'
    ? p.formatNational()
    : p.formatInternational();
}

/**
 * A number written without its country code, rewritten with it, for when the
 * home country changes: "(415) 555-0123" means nothing once home is France.
 * Null if it already has one or isn't a real number in `region`.
 */
export function withCountryCode(value: string, region: Region): string | null {
  const v = value.trim();
  if (v.startsWith('+') || /[a-z#;,]/i.test(v)) return null;
  const p = parsePhoneNumberFromString(v, region.country as CountryCode);
  if (!p?.isValid() || p.ext) return null;
  const out = p.formatInternational();
  return phoneKey(out, region) === phoneKey(v, region) ? out : null;
}
