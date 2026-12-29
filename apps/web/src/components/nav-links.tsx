'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { logout } from '@/server/auth-actions';
import { PHONE_TABS, pinnedItems } from '@/lib/menu';
import { NAV_GROUPS, NAV_ITEMS, type NavItem } from './nav-items';
import { OpenPaletteButton } from './commands/provider';
import { NavIcon } from './brand/icons';

const isActive = (path: string, href: string) =>
  href === '/'
    ? path === '/' || path.startsWith('/review')
    : path === href || path.startsWith(`${href}/`);

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Pinned sections in the desktop header; whatever doesn't fit moves to More. */
export function NavLinks({ menu }: { menu: string[] }) {
  const path = usePathname();
  const pinned = pinnedItems(menu);
  const row = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(pinned.length);

  // Links that don't fit wrap to a second line, which the row's height cuts
  // off. Count the ones on the first line; the rest are hidden and go to More.
  const key = menu.join();
  useIsoLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const links = [...el.children] as HTMLElement[];
      const top = links[0]?.offsetTop ?? 0;
      const wrapped = links.findIndex((l) => l.offsetTop > top);
      if (el.offsetParent !== null) setFits(wrapped < 0 ? links.length : wrapped);
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [key]);

  const shown = pinned.slice(0, fits);
  return (
    <nav aria-label="Main" className="flex min-w-0 flex-1 gap-0.5 text-sm lg:gap-1">
      <div
        ref={row}
        className="relative flex h-7 min-w-0 flex-wrap gap-0.5 overflow-hidden whitespace-nowrap lg:gap-1"
      >
        {pinned.map((l, i) => {
          const active = isActive(path, l.href);
          return (
            <Link
              key={l.href}
              href={l.href}
              aria-current={active ? 'page' : undefined}
              className={`h-7 rounded-md px-2 py-1 transition-colors lg:px-2.5 ${i < fits ? '' : 'invisible'} ${
                active
                  ? 'bg-neutral-100 font-medium text-neutral-950 dark:bg-neutral-800 dark:text-white'
                  : 'text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
              }`}
            >
              {l.label}
            </Link>
          );
        })}
      </div>
      <MoreMenu shown={shown} />
    </nav>
  );
}

/** Close on Escape, on a click elsewhere and on arriving at another page. */
function useDismiss(
  open: boolean,
  close: () => void,
  box: React.RefObject<HTMLElement | null>,
  button: React.RefObject<HTMLButtonElement | null>,
) {
  const path = usePathname();
  useEffect(() => close(), [path, close]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close();
      button.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open, close, box, button]);
}

function MoreMenu({ shown }: { shown: NavItem[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(open, close, box, button);
  // On a page that's only in here, More says which one it is.
  const here = NAV_ITEMS.find((n) => !shown.includes(n) && isActive(path, n.href));
  return (
    <div
      ref={box}
      className="relative shrink-0"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="more-menu"
        onClick={() => setOpen(!open)}
        className={`flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 transition-colors lg:px-2.5 ${
          here || open
            ? 'bg-neutral-100 font-medium text-neutral-950 dark:bg-neutral-800 dark:text-white'
            : 'text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
        }`}
      >
        {here ? (
          <>
            <span className="sr-only">More: </span>
            {here.label}
          </>
        ) : (
          'More'
        )}
        <svg viewBox="0 0 12 12" aria-hidden className="h-3 w-3" fill="none" stroke="currentColor">
          <path d="M3 4.5l3 3 3-3" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div
          id="more-menu"
          className="absolute left-0 top-full z-40 mt-2 w-[30rem] animate-pop-in rounded-2xl border border-neutral-200 bg-white p-3 shadow-pop dark:border-neutral-800 dark:bg-neutral-900"
        >
          <MoreSections skip={shown} onPick={close} />
        </div>
      ) : null}
    </div>
  );
}

/** Every section that isn't already in the bar, under its heading. */
function MoreSections({ skip, onPick }: { skip: NavItem[]; onPick: () => void }) {
  const path = usePathname();
  return (
    <>
      <div className="columns-2 gap-3">
        {NAV_GROUPS.map((g) => {
          const items = NAV_ITEMS.filter((n) => n.group === g.id && !skip.includes(n));
          if (!items.length) return null;
          return (
            <section key={g.id} className="mb-3 break-inside-avoid">
              <h2 className="px-2 pb-1 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                {g.label}
              </h2>
              <ul>
                {items.map((n) => {
                  const active = isActive(path, n.href);
                  return (
                    <li key={n.href}>
                      <Link
                        href={n.href}
                        onClick={onPick}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-sm transition-colors md:min-h-9 ${
                          active
                            ? 'bg-neutral-100 font-medium dark:bg-neutral-800'
                            : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                        }`}
                      >
                        <span className="flex w-5 shrink-0 justify-center text-neutral-500 dark:text-neutral-400">
                          <NavIcon href={n.href} fallback={n.icon} className="h-[18px] w-[18px]" />
                        </span>
                        {n.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="flex items-center justify-between border-t border-neutral-200 px-2 pt-2.5 text-sm dark:border-neutral-800">
        <Link
          href="/settings/menu"
          onClick={onPick}
          className="py-1 text-neutral-600 hover:underline dark:text-neutral-400"
        >
          Edit menu
        </Link>
        <form action={logout}>
          <button className="py-1 text-neutral-600 hover:underline dark:text-neutral-400">
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}

const tabClass = (active: boolean) =>
  `flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
    active ? 'font-semibold text-accent-700 dark:text-accent-400' : 'text-neutral-500'
  }`;

/**
 * The phone tab bar: the first three pinned sections, a big "+" to add
 * someone, Search (the palette), and More for everything else.
 */
export function TabBar({ menu }: { menu: string[] }) {
  const path = usePathname();
  const tabs = pinnedItems(menu).slice(0, PHONE_TABS);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const box = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(open, close, box, button);
  const elsewhere = NAV_ITEMS.some((n) => !tabs.includes(n) && isActive(path, n.href));
  return (
    <nav
      ref={box}
      aria-label="Sections"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200/80 bg-neutral-50/85 backdrop-blur-xl backdrop-saturate-150 md:hidden dark:border-neutral-800/80 dark:bg-neutral-950/85"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {open ? (
        <div
          id="more-tabs"
          className="absolute inset-x-2 bottom-full mb-2 max-h-[calc(100dvh-10rem)] animate-rise-in overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-3 shadow-pop dark:border-neutral-800 dark:bg-neutral-900"
        >
          <MoreSections skip={tabs} onPick={close} />
        </div>
      ) : null}
      <div className="flex h-16 items-stretch">
        {tabs.map((l) => {
          const active = isActive(path, l.href);
          return (
            <Link
              key={l.href}
              href={l.href}
              aria-current={active ? 'page' : undefined}
              className={tabClass(active)}
            >
              <NavIcon href={l.href} fallback={l.icon} />
              <span className="max-w-full truncate px-0.5">{l.tabLabel ?? l.label}</span>
            </Link>
          );
        })}
        <Link
          href="/people/new"
          aria-label="New person"
          className="flex flex-1 items-center justify-center"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-b from-[#ff7a59] to-accent-600 text-2xl text-white shadow-lift transition-transform active:scale-95">
            +
          </span>
        </Link>
        <OpenPaletteButton tour="palette" className={tabClass(false)}>
          <NavIcon href="search" />
          Search
        </OpenPaletteButton>
        <button
          ref={button}
          type="button"
          aria-expanded={open}
          aria-controls="more-tabs"
          onClick={() => setOpen(!open)}
          className={tabClass(open || elsewhere)}
        >
          <NavIcon href="more" />
          More
        </button>
      </div>
    </nav>
  );
}
