import Link from 'next/link';
import { project } from '@crm/core/shared';
import { WORLD_HEIGHT, WORLD_LAND_PATH, WORLD_WIDTH } from './world-land';

export interface MapPlace {
  key: string;
  name: string;
  count: number;
  due: number;
  lat: number;
  lon: number;
}

/**
 * Where your people are: a bubble per city on a plain world outline, drawn on
 * the server with no map tiles. Zooms to the part of the world your places
 * are in. Each bubble links to travel mode for that city.
 */
export function WorldMap({ places, selected }: { places: MapPlace[]; selected?: string | null }) {
  if (places.length === 0) return null;
  const pts = places.map((p) => ({ ...p, ...project(p.lat, p.lon, WORLD_WIDTH, WORLD_HEIGHT) }));
  // Frame the places with some margin, at the world's aspect ratio.
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const aspect = WORLD_WIDTH / WORLD_HEIGHT;
  let w = Math.max(120, Math.max(...xs) - Math.min(...xs) + 80);
  let h = Math.max(120 / aspect, Math.max(...ys) - Math.min(...ys) + 60);
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  w = Math.min(WORLD_WIDTH, w);
  h = Math.min(WORLD_HEIGHT, h);
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const x0 = Math.min(Math.max(0, cx - w / 2), WORLD_WIDTH - w);
  const y0 = Math.min(Math.max(0, cy - h / 2), WORLD_HEIGHT - h);
  const scale = w / WORLD_WIDTH; // bubbles stay the same size on screen
  const max = Math.max(...places.map((p) => p.count));
  const r = (n: number) => (4 + 16 * Math.sqrt(n / max)) * scale;
  const label = new Set(
    [...pts]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map((p) => p.key),
  );
  return (
    <svg
      viewBox={`${x0} ${y0} ${w} ${h}`}
      role="group"
      aria-label={`Map of ${places.length} places where people you know live`}
      className="h-auto w-full"
    >
      <path d={WORLD_LAND_PATH} className="fill-neutral-200 dark:fill-neutral-800" />
      {[...pts]
        .sort((a, b) => b.count - a.count)
        .map((p) => {
          const on = selected === p.key;
          return (
            <Link
              key={p.key}
              href={`/network/places?city=${encodeURIComponent(p.name)}#travel`}
              aria-label={`${p.name}: ${p.count} ${p.count === 1 ? 'person' : 'people'}${p.due ? `, ${p.due} due` : ''}`}
            >
              <circle
                cx={p.x}
                cy={p.y}
                r={r(p.count)}
                strokeWidth={1.5 * scale}
                className={`${
                  p.due ? 'fill-accent-500/70 stroke-accent-700' : 'fill-sky-500/60 stroke-sky-700'
                } ${on ? 'stroke-neutral-950 dark:stroke-white' : ''}`}
              >
                <title>{`${p.name}: ${p.count}`}</title>
              </circle>
              {label.has(p.key) || on ? (
                <text
                  x={p.x}
                  y={p.y - r(p.count) - 3 * scale}
                  textAnchor="middle"
                  aria-hidden
                  style={{ fontSize: `${11 * scale}px` }}
                  className="pointer-events-none fill-neutral-800 font-medium dark:fill-neutral-100"
                >
                  {p.name}
                </text>
              ) : null}
            </Link>
          );
        })}
    </svg>
  );
}
