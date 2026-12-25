/**
 * The owner's country (Settings → Region & display): how dates and times are
 * written, when a week starts, and how to read a phone number that has no
 * country code. The rules themselves are in @crm/core (region.ts, phone.ts).
 */
import {
  DEFAULT_REGION,
  normalizeContact,
  phoneKey,
  regionFor,
  setRegion,
  withCountryCode,
  type DateOrder,
  type Region,
  type WeekStart,
} from '@crm/core';
import { contactMethods, eq, getSetting, setSetting, type Database } from '@crm/db';

const KEY = 'region';

/** What's stored: the calling code and trunk prefix always come from the country. */
export interface RegionChoice {
  country: string;
  dateOrder?: DateOrder;
  hour12?: boolean;
  weekStart?: WeekStart;
}

const ORDERS: DateOrder[] = ['mdy', 'dmy', 'ymd'];
const STARTS: WeekStart[] = [0, 1, 6];

/** A choice with its gaps filled by what's usual in the country. Null for an unknown country. */
export function regionOf(choice: RegionChoice): Region | null {
  const usual = regionFor(String(choice.country));
  if (!usual) return null;
  return {
    ...usual,
    dateOrder: ORDERS.includes(choice.dateOrder!) ? choice.dateOrder! : usual.dateOrder,
    hour12: typeof choice.hour12 === 'boolean' ? choice.hour12 : usual.hour12,
    weekStart: STARTS.includes(choice.weekStart!) ? choice.weekStart! : usual.weekStart,
  };
}

/** The saved region, or null when none was ever picked. */
export function savedRegion(db: Database): Region | null {
  const s = getSetting<RegionChoice>(db, KEY);
  return s?.country ? regionOf(s) : null;
}

/** Make the saved region the one this process uses. */
export function loadRegion(db: Database): Region {
  const saved = savedRegion(db);
  setRegion(saved);
  return saved ?? DEFAULT_REGION;
}

/**
 * Save the choice and use it from now on. Returns null for an unknown
 * country. Changing country also keeps phone numbers pointing at the same
 * people, see `moveCountry`.
 */
export function saveRegion(db: Database, choice: RegionChoice): Region | null {
  const next = regionOf(choice);
  if (!next) return null;
  const saved = savedRegion(db);
  const before = saved ?? DEFAULT_REGION;
  db.transaction(() => {
    if (before.country !== next.country) moveCountry(db, before, next, saved !== null);
    setSetting(db, KEY, {
      country: next.country,
      dateOrder: next.dateOrder,
      hour12: next.hour12,
      weekStart: next.weekStart,
    } satisfies RegionChoice);
  });
  setRegion(next);
  return next;
}

/**
 * A number without a country code means something else after a move.
 *
 * - "(415) 555-0123" was a US number, so it gets its +1 before the home
 *   country becomes France. If it reads as a real number in both countries,
 *   it's only rewritten when the old country was picked by the owner rather
 *   than assumed.
 * - Conversations read from Messages are filed by number (`phoneKey`). Where
 *   a person's number now has another key, their conversations move with it.
 */
function moveCountry(db: Database, before: Region, next: Region, wasPicked: boolean): void {
  if (before.callingCode === next.callingCode && before.trunk === next.trunk) return;
  const moved = new Map<string, string>();
  for (const c of db.select().from(contactMethods).where(eq(contactMethods.kind, 'phone')).all()) {
    const full = withCountryCode(c.value, before);
    const value = full && (wasPicked || !withCountryCode(c.value, next)) ? full : c.value;
    if (value !== c.value) {
      db.update(contactMethods)
        .set({ value, normalized: normalizeContact('phone', value) })
        .where(eq(contactMethods.id, c.id))
        .run();
    }
    const from = phoneKey(c.value, before);
    const to = phoneKey(value, next);
    if (from && to && from !== to) moved.set(`phone:${from}`, `phone:${to}`);
  }
  for (const [from, to] of moved) refile(db, from, to);
}

/** Move one handle's conversation to another, adding to what's already there. */
function refile(db: Database, from: string, to: string): void {
  const sql = db.$client;
  sql
    .prepare(
      `insert into comm_days (handle, day, channel, inbound, outbound, seconds, created_at, updated_at)
       select ?, day, channel, inbound, outbound, seconds, created_at, updated_at
       from comm_days where handle = ?
       on conflict (handle, day, channel) do update set
         inbound = inbound + excluded.inbound,
         outbound = outbound + excluded.outbound,
         seconds = seconds + excluded.seconds`,
    )
    .run(to, from);
  sql.prepare('delete from comm_days where handle = ?').run(from);
  // One thread per handle: keep whichever heard from them last.
  sql
    .prepare(
      `delete from comm_threads where handle in (?, ?) and handle <> (
         select handle from comm_threads where handle in (?, ?)
         order by max(coalesce(last_in_at, 0), coalesce(last_out_at, 0)) desc limit 1)`,
    )
    .run(from, to, from, to);
  sql.prepare('update comm_threads set handle = ? where handle = ?').run(to, from);
}
