'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** Settings pages by subject. A new page is one entry in the group it fits. */
const GROUPS = [
  {
    label: 'General',
    tabs: [
      { href: '/settings', label: 'Access' },
      { href: '/settings/sign-in', label: 'Sign-in' },
      { href: '/settings/region', label: 'Region & display' },
      { href: '/settings/menu', label: 'Menu' },
      { href: '/settings/fields', label: 'Fields' },
    ],
  },
  {
    label: 'Staying in touch',
    tabs: [
      { href: '/settings/loop', label: 'Daily loop' },
      { href: '/settings/notifications', label: 'Notifications' },
      { href: '/settings/texts', label: 'Texts & plan' },
    ],
  },
  {
    label: 'Connected',
    tabs: [
      { href: '/settings/claude', label: 'Claude' },
      { href: '/settings/iphone', label: 'iPhone' },
      { href: '/settings/photos', label: 'Photos' },
      { href: '/settings/email', label: 'Email' },
      { href: '/settings/google', label: 'Google Contacts' },
      { href: '/settings/comms', label: 'Comms' },
      { href: '/settings/integrations', label: 'Integrations' },
    ],
  },
  {
    label: 'This CRM',
    tabs: [
      { href: '/settings/backups', label: 'Backups' },
      { href: '/settings/updates', label: 'Updates' },
      { href: '/settings/status', label: 'Status' },
    ],
  },
];

/** A grouped list beside the page on a computer, a swipeable row on a phone. */
export function SettingsTabs() {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  // On a phone, bring the open page's tab into view in the row.
  useEffect(() => {
    const el = nav.current;
    const on = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [path]);
  return (
    <nav
      ref={nav}
      aria-label="Settings"
      className="relative mb-6 flex gap-1 overflow-x-auto border-b border-neutral-200 text-sm md:mb-0 md:block md:space-y-5 md:overflow-visible md:border-0 dark:border-neutral-800"
    >
      {GROUPS.map((g) => (
        <div key={g.label} role="group" aria-label={g.label} className="flex gap-1 md:block">
          <div
            aria-hidden
            className="mb-1 hidden px-2.5 text-xs font-medium text-neutral-500 md:block dark:text-neutral-400"
          >
            {g.label}
          </div>
          {g.tabs.map((t) => {
            const active = t.href === '/settings' ? path === t.href : path.startsWith(t.href);
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? 'page' : undefined}
                className={`-mb-px block whitespace-nowrap border-b-2 px-3 py-2 md:mb-0 md:rounded-md md:border-0 md:px-2.5 md:py-1.5 ${
                  active
                    ? 'border-neutral-900 font-medium md:bg-neutral-200/70 dark:border-neutral-100 dark:md:bg-neutral-800'
                    : 'border-transparent text-neutral-500 hover:text-neutral-900 md:hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-neutral-100 dark:md:hover:bg-neutral-900'
                }`}
              >
                {t.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
