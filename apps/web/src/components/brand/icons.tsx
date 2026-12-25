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
  // Debrief: a microphone.
  '/debrief': (
    <>
      <rect x="7.5" y="2.75" width="5" height="9" rx="2.5" />
      <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.25" />
    </>
  ),
  // Insights: rising bars.
  '/insights': <path d="M3 16.75h14M5.5 13.5V11M10 13.5v-6M14.5 13.5V4" />,
  // Suggestions: a tray with something in it.
  '/suggestions': (
    <path d="M3 11.5l2.2-6.6c.2-.55.7-.9 1.25-.9h7.1c.55 0 1.05.35 1.25.9L17 11.5v3.25c0 .7-.55 1.25-1.25 1.25H4.25C3.55 16 3 15.45 3 14.75zM3 11.5h4l1 1.75h4l1-1.75h4" />
  ),
  // Waiting on you: an arrow back.
  '/waiting': <path d="M7.5 4.5L3.5 8.5l4 4M3.5 8.5h8a5 5 0 0 1 5 5v2" />,
  // Rules: a bolt.
  '/rules': <path d="M11 2.75L4.5 11.5H9.5l-.75 5.75L15.5 8.5h-5z" />,
  // Follow-ups: round again.
  '/follow-ups': (
    <path d="M16.25 8.5a6.5 6.5 0 0 0-12-1.5M3.75 3.5V7h3.5M3.75 11.5a6.5 6.5 0 0 0 12 1.5M16.25 16.5V13h-3.5" />
  ),
  // Event mode: a name badge.
  '/events': (
    <>
      <rect x="4" y="5" width="12" height="12" rx="2" />
      <path d="M8 5V3h4v2M7.25 14.25c.35-1.35 1.4-2 2.75-2s2.4.65 2.75 2" />
      <circle cx="10" cy="9.5" r="1.4" />
    </>
  ),
  more: <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />,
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
