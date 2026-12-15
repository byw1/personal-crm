'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Today' },
  { href: '/people', label: 'People' },
  { href: '/companies', label: 'Companies' },
  { href: '/data', label: 'Import & export' },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="flex gap-1 text-sm">
      {LINKS.map((l) => {
        const active =
          l.href === '/' ? path === '/' || path.startsWith('/review') : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-md px-2.5 py-1 ${
              active
                ? 'bg-neutral-200 font-medium dark:bg-neutral-800'
                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900'
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
