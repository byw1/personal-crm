'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/settings', label: 'Access' },
  { href: '/settings/sign-in', label: 'Sign-in' },
  { href: '/settings/region', label: 'Region & display' },
  { href: '/settings/fields', label: 'Fields' },
  { href: '/settings/loop', label: 'Daily loop' },
  { href: '/settings/notifications', label: 'Notifications' },
  { href: '/settings/photos', label: 'Photos' },
  { href: '/settings/iphone', label: 'iPhone' },
  { href: '/settings/texts', label: 'Texts & plan' },
  { href: '/settings/backups', label: 'Backups' },
  { href: '/settings/updates', label: 'Updates' },
  { href: '/settings/email', label: 'Email' },
  { href: '/settings/google', label: 'Google Contacts' },
  { href: '/settings/claude', label: 'Claude' },
  { href: '/settings/integrations', label: 'Integrations' },
  { href: '/settings/comms', label: 'Comms' },
  { href: '/settings/status', label: 'Status' },
];

export function SettingsTabs() {
  const path = usePathname();
  return (
    <nav
      aria-label="Settings"
      className="mb-6 flex gap-1 overflow-x-auto border-b border-neutral-200 text-sm dark:border-neutral-800"
    >
      {TABS.map((t) => {
        const active = t.href === '/settings' ? path === t.href : path.startsWith(t.href);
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
