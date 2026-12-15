'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_ITEMS } from './nav-items';
import { OpenPaletteButton } from './commands/provider';
import { NavIcon } from './brand/icons';

const isActive = (path: string, href: string) =>
  href === '/'
    ? path === '/' || path.startsWith('/review')
    : path === href || path.startsWith(`${href}/`);

/** Sections in the desktop header. */
export function NavLinks() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-0.5 whitespace-nowrap text-sm lg:gap-1">
      {NAV_ITEMS.filter((l) => l.header).map((l) => {
        const active = isActive(path, l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-md px-2 py-1 transition-colors lg:px-2.5 ${
              active
                ? 'bg-white font-medium text-neutral-900 shadow-card ring-1 ring-neutral-200 dark:bg-neutral-800 dark:text-white dark:ring-neutral-700'
                : 'text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The phone tab bar: sections in thumb reach, a big "+" to add someone in the
 * middle, and Search (the palette) at the end.
 */
export function TabBar() {
  const path = usePathname();
  const tabs = NAV_ITEMS.filter((l) => l.tab);
  // With Search taking the last slot, put "+" in the middle of the row.
  const half = Math.ceil((tabs.length + 1) / 2);
  const tab = (l: (typeof tabs)[number]) => {
    const active = isActive(path, l.href);
    return (
      <Link
        key={l.href}
        href={l.href}
        aria-current={active ? 'page' : undefined}
        className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
          active ? 'font-semibold text-accent-700 dark:text-accent-400' : 'text-neutral-500'
        }`}
      >
        <NavIcon href={l.href} fallback={l.icon} />
        {l.tabLabel ?? l.label}
      </Link>
    );
  };
  return (
    <nav
      aria-label="Sections"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200/80 bg-neutral-50/85 backdrop-blur-xl backdrop-saturate-150 md:hidden dark:border-neutral-800/80 dark:bg-neutral-950/85"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="flex h-16 items-stretch">
        {tabs.slice(0, half).map(tab)}
        <Link
          href="/people/new"
          aria-label="New person"
          className="flex flex-1 items-center justify-center"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-b from-[#ff7a59] to-accent-600 text-2xl text-white shadow-lift transition-transform active:scale-95">
            +
          </span>
        </Link>
        {tabs.slice(half).map(tab)}
        <OpenPaletteButton
          tour="palette"
          className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-neutral-500"
        >
          <NavIcon href="search" />
          Search
        </OpenPaletteButton>
      </div>
    </nav>
  );
}
