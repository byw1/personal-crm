import { CITIES } from './cities.js';

/**
 * Places: matching the free-text cities on people's records, placing them on
 * a map, and measuring how far apart they are. No network lookups.
 */

/** Lowercase, accents off, punctuation and extra spaces gone: "São Paulo " → "sao paulo". */
export function normalizePlace(input: string | null | undefined): string {
  return (input ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface KnownCity {
  name: string;
  country: string;
  lat: number;
  lon: number;
}

let byName: Map<string, KnownCity> | null = null;
function index(): Map<string, KnownCity> {
  if (byName) return byName;
  byName = new Map();
  for (const [name, country, lat, lon, aka] of CITIES) {
    const city = { name, country, lat, lon };
    for (const n of [name, ...(aka ?? [])]) {
      const key = normalizePlace(n);
      if (key && !byName.has(key)) byName.set(key, city);
    }
  }
  return byName;
}

/**
 * The built-in city a typed name means, if any: "SF" → San Francisco. A
 * country, when given, must agree (Portland, US vs. a Portland elsewhere).
 */
export function lookupCity(
  name: string | null | undefined,
  country?: string | null,
): KnownCity | null {
  const key = normalizePlace(name);
  if (!key) return null;
  const hit = index().get(key) ?? null;
  if (!hit) return null;
  const c = normalizePlace(country);
  if (c && c.length === 2 && c !== hit.country.toLowerCase()) return null;
  return hit;
}

/** Every name the gazetteer knows, for finding a city inside a sentence. */
export function knownCityNames(): string[] {
  return [...index().keys()];
}

/** Great-circle distance in kilometres. */
export function distanceKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Equirectangular projection into a `width` × `height` box (the map is drawn
 * the same way), clipped to the latitudes people live at.
 */
export const MAP_LAT_TOP = 75;
export const MAP_LAT_BOTTOM = -50;
export function project(
  lat: number,
  lon: number,
  width: number,
  height: number,
): { x: number; y: number } {
  return {
    x: ((lon + 180) / 360) * width,
    y: ((MAP_LAT_TOP - lat) / (MAP_LAT_TOP - MAP_LAT_BOTTOM)) * height,
  };
}
