/**
 * Line icons for the sections, 20px grid, drawn to match the mark's round,
 * even strokes. Keyed by a section's href so NAV_ITEMS stays plain data; a new
 * section without an entry here falls back to its one-character `icon`.
 */
const PATHS: Record<string, React.ReactNode> = {
  // Today: a sun rising.
  '/': (
    <>
      <circle cx="10" cy="10" r="3.25" />
      <path d="M10 2.75v1.5M10 15.75v1.5M2.75 10h1.5M15.75 10h1.5M4.9 4.9l1.05 1.05M14.05 14.05l1.05 1.05M4.9 15.1l1.05-1.05M14.05 5.95l1.05-1.05" />
    </>
  ),
  // People: two heads.
  '/people': (
    <>
      <circle cx="7.5" cy="7" r="2.75" />
      <path d="M2.75 16.25c.5-2.6 2.4-4 4.75-4s4.25 1.4 4.75 4" />
      <path d="M12.75 4.6a2.75 2.75 0 0 1 0 4.8M14.5 12.4c1.5.5 2.5 1.75 2.75 3.85" />
    </>
  ),
  // Companies: a building.
  '/companies': (
    <>
      <rect x="4" y="3" width="8.5" height="14" rx="1.25" />
      <path d="M12.5 8h2.25c.7 0 1.25.55 1.25 1.25V17M7 6.5h2.5M7 9.5h2.5M7 12.5h2.5M2.75 17h14.5" />
    </>
  ),
  // Smart lists: lines with a spark.
  '/lists': (
    <>
      <path d="M3.25 5.5h7.5M3.25 10h7.5M3.25 14.5h11.5" />
      <path d="M15 3.5l.7 1.55 1.55.7-1.55.7L15 8l-.7-1.55-1.55-.7 1.55-.7z" />
    </>
  ),
  // Network: three people, linked.
  '/network': (
    <>
      <circle cx="10" cy="4.75" r="2" />
      <circle cx="4.5" cy="14.5" r="2" />
      <circle cx="15.5" cy="14.5" r="2" />
      <path d="M9 6.5l-3.5 6.25M11 6.5l3.5 6.25M6.5 14.5h7" />
    </>
  ),
  '/data': <path d="M6.5 3.5v12M3.5 12.5l3 3 3-3M13.5 16.5v-12M10.5 7.5l3-3 3 3" />,
  '/settings': (
    <>
      <circle cx="10" cy="10" r="2.5" />
      <path d="M10 2.75l1.3 1.9 2.25-.5.5 2.25 1.9 1.3-1.15 2.3 1.15 2.3-1.9 1.3-.5 2.25-2.25-.5-1.3 1.9-1.3-1.9-2.25.5-.5-2.25-1.9-1.3L4.2 10 3.05 7.7l1.9-1.3.5-2.25 2.25.5z" />
    </>
  ),
  '/trash': (
    <path d="M3.5 5.5h13M8 5.5V4c0-.55.45-1 1-1h2c.55 0 1 .45 1 1v1.5M5 5.5l.75 10.25c.05.7.6 1.25 1.3 1.25h5.9c.7 0 1.25-.55 1.3-1.25L15 5.5" />
  ),
  // Send texts: a speech bubble with a tail.
  '/send': (
    <>
      <path d="M4.5 4h11c.83 0 1.5.67 1.5 1.5v6.5c0 .83-.67 1.5-1.5 1.5H9l-3.5 3v-3h-1c-.83 0-1.5-.67-1.5-1.5V5.5C3 4.67 3.67 4 4.5 4z" />
      <path d="M7 8.75h6" />
    </>
  ),
  // Plan the week: a calendar page.
  '/plan': (
    <>
      <rect x="3" y="4.25" width="14" height="12.5" rx="2" />
      <path d="M3 8h14M7 2.75v3M13 2.75v3M6.5 11h2M11.5 11h2M6.5 14h2" />
    </>
  ),
  // Help: a question mark in a circle.
  '/help': (
    <>
      <circle cx="10" cy="10" r="7.25" />
      <path d="M7.9 7.75a2.15 2.15 0 1 1 3.05 1.95c-.6.3-.95.8-.95 1.45v.35" />
      <circle cx="10" cy="13.9" r=".4" fill="currentColor" />
    </>
  ),
  search: (
    <>
      <circle cx="8.75" cy="8.75" r="5.25" />
      <path d="M12.75 12.75l4 4" />
    </>
  ),
};

export function NavIcon({
  href,
  fallback,
  className = 'h-[22px] w-[22px]',
}: {
  href: string;
  fallback?: string;
  className?: string;
}) {
  const path = PATHS[href];
  if (!path)
    return (
      <span aria-hidden className="text-lg leading-none">
        {fallback}
      </span>
    );
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {path}
    </svg>
  );
}
