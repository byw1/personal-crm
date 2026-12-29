import { afterEach, describe, expect, it } from 'vitest';
import {
  combineContacts,
  countryFromLanguages,
  countryList,
  emptyContact,
  formatCount,
  formatDate,
  formatDateTime,
  formatDayRange,
  formatMonthDay,
  formatPartialDate,
  formatPhone,
  formatTime,
  parseBirthday,
  phoneKey,
  regionFor,
  setRegion,
  shortDay,
  tidyPhone,
  weekIndex,
  weekStart,
  weekdaysInOrder,
  withCountryCode,
} from '../src/index';

const at = (country: string) => setRegion(regionFor(country));
afterEach(() => setRegion(null));

describe('dates and times', () => {
  const t = new Date(2026, 11, 21, 15, 5);

  it('keeps the US style until a country is picked', () => {
    expect(formatDate(t)).toBe('Dec 21, 2026');
    expect(formatDateTime(t, { weekday: 'short', year: false })).toBe('Mon, Dec 21, 3:05 PM');
    expect(formatMonthDay(3, 4, 1990)).toBe('March 4, 1990');
    expect(shortDay('2026-12-21')).toBe('Mon, Dec 21');
    expect(formatPartialDate('2019-06')).toBe('June 2019');
    expect(formatDayRange('2026-01-05', '2026-01-08')).toBe('Jan 5–8');
    expect(weekStart(t).getDay()).toBe(1);
  });

  it('puts the day first in the UK', () => {
    at('GB');
    expect(formatDate(t)).toBe('21 Dec 2026');
    expect(formatDateTime(t, { weekday: 'short', year: false })).toBe('Mon, 21 Dec, 15:05');
    expect(formatMonthDay(3, 4, 1990)).toBe('4 March 1990');
    expect(shortDay('2026-12-21')).toBe('Mon, 21 Dec');
    expect(formatPartialDate('2019-06-14')).toBe('14 June 2019');
    expect(formatDayRange('2026-01-05', '2026-01-08')).toBe('5–8 Jan');
    expect(formatDayRange('2026-01-30', '2026-02-02')).toBe('30 Jan – 2 Feb');
  });

  it('puts the year first in Japan', () => {
    at('JP');
    expect(formatDate(t)).toBe('2026 Dec 21');
    expect(formatPartialDate('2019-06')).toBe('2019 June');
  });

  it('writes midnight and noon right, and other time zones', () => {
    expect(formatTime(new Date(2026, 0, 1, 0, 5))).toBe('12:05 AM');
    expect(formatTime(new Date(2026, 0, 1, 12, 0))).toBe('12:00 PM');
    expect(formatTime(new Date('2026-01-01T00:30:00Z'), 'Asia/Tokyo')).toBe('9:30 AM');
    at('DE');
    expect(formatTime(new Date(2026, 0, 1, 0, 5))).toBe('00:05');
    expect(() => formatTime(new Date(), 'Nowhere/Land')).toThrow();
  });

  it('reads slashed birthdays the local way, unless only one way fits', () => {
    expect(parseBirthday('04/12/1990')).toEqual({ month: 4, day: 12, year: 1990 });
    expect(parseBirthday('25/12/1990')).toEqual({ month: 12, day: 25, year: 1990 });
    expect(parseBirthday('04.12.1990')).toEqual({ month: 12, day: 4, year: 1990 });
    at('GB');
    expect(parseBirthday('04/12/1990')).toEqual({ month: 12, day: 4, year: 1990 });
    expect(parseBirthday('12/25/1990')).toEqual({ month: 12, day: 25, year: 1990 });
    expect(parseBirthday('1990-04-12')).toEqual({ month: 4, day: 12, year: 1990 });
  });

  it('starts weeks on the chosen day, and weekIndex agrees with weekStart', () => {
    for (const [country, first] of [
      ['US', 0],
      ['GB', 1],
      ['EG', 6],
    ] as const) {
      at(country);
      expect(weekStart(t).getDay()).toBe(first);
      expect(weekdaysInOrder()[0]!.value).toBe(first);
      for (let i = 0; i < 14; i++) {
        const d = new Date(2026, 11, 1 + i, 13);
        expect(weekIndex(d)).toBe(weekIndex(weekStart(d)));
        expect(weekIndex(new Date(+weekStart(d) - 1))).toBe(weekIndex(d) - 1);
      }
    }
  });
});

describe('countries', () => {
  it('knows what is usual in every country it lists', () => {
    for (const { code, name } of countryList()) {
      expect(name).not.toBe('');
      expect(regionFor(code)?.callingCode).toMatch(/^\d{1,3}$/);
    }
    expect(regionFor('gb')).toEqual({
      country: 'GB',
      locale: 'en-GB-u-ca-gregory-nu-latn',
      dateOrder: 'dmy',
      hour12: false,
      weekStart: 1,
      callingCode: '44',
      trunk: '0',
    });
    expect(regionFor('ZZ')).toBeNull();
  });

  it('reads the browser language', () => {
    expect(countryFromLanguages('en-GB,en;q=0.9,en-US;q=0.8')).toBe('GB');
    expect(countryFromLanguages('zh-Hant-TW')).toBe('TW');
    expect(countryFromLanguages('fr,en;q=0.5')).toBeNull();
    expect(countryFromLanguages(null)).toBeNull();
  });

  it('groups big numbers the local way', () => {
    expect(formatCount(12345)).toBe('12,345');
    at('DE');
    expect(formatCount(12345)).toBe('12.345');
  });
});

describe('phone numbers', () => {
  /** One number per country, as written at home and as Messages files it. */
  const NUMBERS: [string, string, string, string][] = [
    ['GB', '020 7946 0958', '+442079460958', '020 7946 0958'],
    ['FR', '0612345678', '+33612345678', '06 12 34 56 78'],
    ['ES', '612345678', '+34612345678', '612 34 56 78'],
    ['DE', '030 12345678', '+493012345678', '030 12345678'],
    ['AU', '0412345678', '+61412345678', '0412 345 678'],
    ['IT', '3123456789', '+393123456789', '312 345 6789'],
    ['IT', '0612345678', '+390612345678', '06 1234 5678'],
    ['DK', '32123456', '+4532123456', '32 12 34 56'],
    ['SG', '81234567', '+6581234567', '8123 4567'],
    ['IN', '08123456789', '+918123456789', '081234 56789'],
    ['BR', '11961234567', '+5511961234567', '(11) 96123-4567'],
    ['CN', '13123456789', '+8613123456789', '131 2345 6789'],
    ['US', '4155550123', '+14155550123', '(415) 555-0123'],
  ];

  it('matches a number written at home with its international form', () => {
    for (const [country, home, full, pretty] of NUMBERS) {
      at(country);
      const key = phoneKey(full);
      expect(phoneKey(home), country).toBe(key);
      expect(phoneKey(`00${full.slice(1)}`), country).toBe(key);
      expect(formatPhone(home), country).toBe(pretty);
      expect(formatPhone(full), country).toBe(pretty);
      expect(phoneKey(pretty), country).toBe(key);
    }
  });

  it('gives a + number the same key everywhere: the last 10 digits, as before', () => {
    for (const { code } of countryList()) {
      at(code);
      for (const [, , full] of NUMBERS) expect(phoneKey(full)).toBe(full.slice(1).slice(-10));
    }
  });

  it('changes nothing about matching in the US', () => {
    const old = (v: string) => {
      const d = v.replace(/\D/g, '');
      return d.length >= 7 ? d.slice(-10) : null;
    };
    for (const v of ['555-0100', '(512) 555-0100', '1 512 555 0100', '06 12 34 56 78', '12345'])
      expect(phoneKey(v)).toBe(old(v));
  });

  it('ignores the (0) in "+33 (0)6…"', () => {
    expect(phoneKey('+33 (0)6 12 34 56 78')).toBe('3612345678');
  });

  it('keeps the country code on numbers from elsewhere', () => {
    expect(tidyPhone('+442079460958')).toBe('+44 20 7946 0958');
    at('GB');
    expect(tidyPhone('+1 415.555.0123')).toBe('+1 415 555 0123');
    expect(tidyPhone('ext 4, 020 7946 0958')).toBeNull();
    expect(tidyPhone('12345')).toBeNull();
  });

  it('adds the country code before a move', () => {
    expect(withCountryCode('(415) 555-0123', regionFor('US')!)).toBe('+1 415 555 0123');
    expect(withCountryCode('+1 415 555 0123', regionFor('US')!)).toBeNull();
    expect(withCountryCode('06 12 34 56 78', regionFor('US')!)).toBeNull();
  });

  it('spots the same person in an import', () => {
    at('ES');
    const c = (value: string) => ({
      ...emptyContact(),
      firstName: 'Ana',
      phones: [{ value, label: null }],
    });
    expect(combineContacts([c('612 34 56 78'), c('+34 612345678')])).toHaveLength(1);
  });
});
