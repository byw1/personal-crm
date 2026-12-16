/**
 * Trips for travel mode: ones you add by hand, and ones spotted on your
 * calendar by the Mac app (`/api/local/trips/sync`). Both live in
 * `app_settings`, so there's no table to migrate.
 */
import { randomUUID } from 'node:crypto';
import { getSetting, setSetting, type Database } from '@crm/db';
import {
  detectTrips,
  lookupCity,
  normalizePlace,
  parseDay,
  placeKey,
  todayIn,
  type TripCity,
  type TripEvent,
} from '@crm/core/shared';
import { InputError } from './mutations';
import {
  CALENDAR_TRIPS_SETTING,
  HOME_SETTING,
  TRIPS_SETTING,
  loadNetwork,
  placesData,
  type SavedTrip,
} from './network';

const MAX_TRIPS = 50;

export function addTrip(
  db: Database,
  input: { city: string; startOn: string; endOn?: string | null },
  today = todayIn(),
): string {
  const city = input.city.trim().replace(/\s+/g, ' ');
  if (!city) throw new InputError('Where are you going?');
  if (city.length > 80) throw new InputError('That city name is too long.');
  if (!parseDay(input.startOn)) throw new InputError('Pick the day you arrive.');
  const endOn = input.endOn?.trim() || null;
  if (endOn && !parseDay(endOn)) throw new InputError('Pick the day you leave.');
  if (endOn && endOn < input.startOn) throw new InputError('You leave before you arrive.');
  if ((endOn ?? input.startOn) < today) throw new InputError('That trip is already over.');
  const trips = (getSetting<SavedTrip[]>(db, TRIPS_SETTING) ?? []).filter(
    (t) => (t.endOn ?? t.startOn) >= today,
  );
  if (trips.length >= MAX_TRIPS)
    throw new InputError('That’s a lot of trips. Remove an old one first.');
  const id = `trip_${randomUUID().slice(0, 8)}`;
  trips.push({ id, city, startOn: input.startOn, endOn });
  setSetting(db, TRIPS_SETTING, trips);
  return id;
}

/** Remove a trip you added, or hide one found on the calendar. Returns how to put it back. */
export function removeTrip(db: Database, id: string): () => void {
  if (id.startsWith('cal:')) {
    const key = `${CALENDAR_TRIPS_SETTING}.dismissed`;
    const before = getSetting<string[]>(db, key) ?? [];
    setSetting(db, key, [...new Set([...before, id])].slice(-200));
    return () => setSetting(db, key, before);
  }
  const before = getSetting<SavedTrip[]>(db, TRIPS_SETTING) ?? [];
  setSetting(
    db,
    TRIPS_SETTING,
    before.filter((t) => t.id !== id),
  );
  return () => setSetting(db, TRIPS_SETTING, before);
}

export function setHomeCity(db: Database, city: string | null): void {
  const v = city?.trim().replace(/\s+/g, ' ') || null;
  if (v && v.length > 80) throw new InputError('That city name is too long.');
  setSetting(db, HOME_SETTING, v ?? undefined);
}

export interface TripsSyncResult {
  seen: number;
  trips: number;
}

/**
 * Upcoming calendar events from the Mac app. Any whose location or title
 * names a city where people you know live (not home) becomes a trip. Replaces
 * the last list, so a cancelled trip disappears.
 */
export function syncCalendarTrips(
  db: Database,
  events: TripEvent[],
  now = new Date(),
): TripsSyncResult {
  const base = loadNetwork(db, now);
  const { places, home } = placesData(db, base);
  const cities: TripCity[] = places.map((p) => {
    const known = lookupCity(p.name);
    const aliases = known ? [normalizePlace(known.name)].filter((a) => a !== p.key) : [];
    return { key: p.key, name: p.name, aliases };
  });
  const list = Array.isArray(events) ? events.slice(0, 2000) : [];
  const trips = detectTrips(list, cities, {
    home: home ? placeKey(home) : null,
    today: todayIn(undefined, now),
  });
  setSetting(db, CALENDAR_TRIPS_SETTING, { at: now.toISOString(), trips });
  return { seen: list.length, trips: trips.length };
}
