'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const NETWORK_TABS = [
  { href: '/network', label: 'Graph' },
  { href: '/network/intros', label: 'Warm intros' },
  { href: '/network/places', label: 'Places & travel' },
  { href: '/network/gather', label: 'Plan a gathering' },
  { href: '/network/occasions', label: 'Gifts & dates' },
];

/** The Network section's own tabs, under the page title. */
export function NetworkTabs() {
  const path = usePathname();
  return (
    <nav
      aria-label="Network"
      className="mb-6 flex gap-1 overflow-x-auto border-b border-neutral-200 text-sm dark:border-neutral-800"
    >
      {NETWORK_TABS.map((t) => {
        const active = t.href === '/network' ? path === t.href : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 ${
              active
                ? 'border-neutral-900 font-medium dark:border-neutral-100'
                : 'border-transparent text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100'
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
