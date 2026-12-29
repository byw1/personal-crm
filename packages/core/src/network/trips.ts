import { todayIn } from '../dates.js';
import { currentRegion, dayText } from '../region.js';
import { normalizePlace } from './geo.js';

/**
 * Travel mode: spotting trips on your calendar. An upcoming event whose
 * location (or title) names a city where people you know live, and that isn't
 * your home city, is a trip there. Events in the same city a day or less
 * apart are one trip.
 */
export interface TripEvent {
  id: string;
  title?: string | null;
  location?: string | null;
  /** ISO instants. */
  start: string;
  end: string;
  allDay?: boolean;
}

export interface TripCity {
  /** The grouping key the Places page uses (see `placeKey`). */
  key: string;
  name: string;
  /** Other names that mean the same place ("sf"), already normalized. */
  aliases?: string[];
}

export interface DetectedTrip {
  id: string;
  cityKey: string;
  city: string;
  startOn: string;
  endOn: string;
  /** Titles of the events it came from, for the card. */
  titles: string[];
  source: 'calendar';
}

const DAY = 864e5;

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
}

/** The grouping key for a person's place: normalized city, plus country when known. */
export function placeKey(city: string | null | undefined): string {
  return normalizePlace(city);
}

export function detectTrips(
  events: TripEvent[],
  cities: TripCity[],
  opts: { home?: string | null; today: string; timeZone?: string; aheadDays?: number },
): DetectedTrip[] {
  const home = opts.home ? placeKey(opts.home) : '';
  const ahead = opts.aheadDays ?? 120;
  // Longest names first, so "New York" wins over "York".
  const names: { needle: string; city: TripCity }[] = [];
  for (const c of cities) {
    if (!c.key || c.key === home) continue;
    for (const n of new Set([c.key, normalizePlace(c.name), ...(c.aliases ?? [])])) {
      if (n.length >= 3 || (c.aliases ?? []).includes(n)) names.push({ needle: ` ${n} `, city: c });
    }
  }
  names.sort((a, b) => b.needle.length - a.needle.length);

  const hits: { city: TripCity; startOn: string; endOn: string; title: string }[] = [];
  for (const e of events) {
    if (!e || typeof e.start !== 'string' || typeof e.end !== 'string') continue;
    const start = new Date(e.start);
    let end = new Date(e.end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    if (e.allDay && end > start) end = new Date(end.getTime() - 1); // all-day ends are exclusive
    const startOn = todayIn(opts.timeZone, start);
    const endOn = todayIn(opts.timeZone, end < start ? start : end);
    if (dayDiff(opts.today, endOn) < 0 || dayDiff(opts.today, startOn) > ahead) continue;
    const text = ` ${normalizePlace(`${e.location ?? ''} ${e.title ?? ''}`)} `;
    const hit = names.find((n) => text.includes(n.needle));
    if (!hit) continue;
    hits.push({ city: hit.city, startOn, endOn, title: (e.title ?? '').trim() || 'Event' });
  }

  hits.sort((a, b) => a.city.key.localeCompare(b.city.key) || a.startOn.localeCompare(b.startOn));
  const trips: DetectedTrip[] = [];
  for (const h of hits) {
    const last = trips[trips.length - 1];
    if (last && last.cityKey === h.city.key && dayDiff(last.endOn, h.startOn) <= 1) {
      if (h.endOn > last.endOn) last.endOn = h.endOn;
      if (!last.titles.includes(h.title) && last.titles.length < 5) last.titles.push(h.title);
      continue;
    }
    trips.push({
      id: `cal:${h.city.key}:${h.startOn}`,
      cityKey: h.city.key,
      city: h.city.name,
      startOn: h.startOn,
      endOn: h.endOn,
      titles: [h.title],
      source: 'calendar',
    });
  }
  return trips.sort((a, b) => a.startOn.localeCompare(b.startOn));
}

/** "Jan 5", "Jan 5–8", "Jan 30 – Feb 2"; "5–8 Jan" where the day goes first. */
export function formatDayRange(startOn: string, endOn?: string | null): string {
  const [, sm, sd] = startOn.split('-').map(Number) as [number, number, number];
  const s = dayText({ month: sm, day: sd });
  if (!endOn || endOn === startOn) return s;
  const [, em, ed] = endOn.split('-').map(Number) as [number, number, number];
  const e = dayText({ month: em, day: ed });
  if (em !== sm) return `${s} – ${e}`;
  return currentRegion().dateOrder === 'dmy' ? `${sd}–${e}` : `${s}–${ed}`;
}
