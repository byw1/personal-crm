import Link from 'next/link';
import { logout } from '@/server/auth-actions';
import { NavLinks, TabBar } from './nav-links';
import { ShellProviders } from './shell/providers';
import { OpenPaletteButton } from './commands/provider';
import { ServiceWorker } from './shell/service-worker';
import { Logo } from './brand/logo';
import { ThemeToggle } from './brand/theme';
import { NavIcon } from './brand/icons';

/**
 * The frame around every signed-in page. On a phone: a slim top bar and a
 * tab bar at the bottom, in thumb reach. On a computer: one header with the
 * sections and a search button that opens the ⌘K palette.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <ShellProviders>
      <div className="min-h-screen pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-white px-3 py-2 text-sm font-medium shadow focus:not-sr-only focus:fixed focus:left-3 focus:top-3 dark:bg-neutral-900"
        >
          Skip to content
        </a>
        <header
          className="sticky top-0 z-30 border-b border-neutral-200/80 bg-neutral-50/80 backdrop-blur-xl backdrop-saturate-150 dark:border-neutral-800/80 dark:bg-neutral-950/80"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2.5 lg:gap-4">
            <Link href="/" className="shrink-0 rounded-md transition-opacity hover:opacity-80">
              <Logo />
            </Link>
            <div className="hidden md:block">
              <NavLinks />
            </div>
            <OpenPaletteButton
              label="Search or jump to… ⌘K"
              tour="palette"
              className="ml-auto hidden shrink-0 items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-500 shadow-card transition-colors hover:border-neutral-300 hover:text-neutral-600 md:flex xl:w-64 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:border-neutral-700"
            >
              <NavIcon href="search" className="h-4 w-4 xl:hidden" />
              <span className="hidden xl:inline">Search or jump to…</span>
              <kbd
                aria-hidden="true"
                className="rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-sans text-[11px] text-neutral-500 dark:border-neutral-700 dark:bg-neutral-800"
              >
                ⌘K
              </kbd>
            </OpenPaletteButton>
            <ThemeToggle className="ml-auto md:ml-0" />
            {/* Phone: the tab bar has no room for Settings, so it sits up here. */}
            <Link
              href="/settings"
              aria-label="Settings"
              className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-200/60 hover:text-neutral-900 md:hidden dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
            >
              <NavIcon href="/settings" className="h-[18px] w-[18px]" />
            </Link>
            <Link
              href="/help"
              className="hidden whitespace-nowrap text-sm text-neutral-500 transition-colors hover:text-neutral-900 md:block dark:hover:text-neutral-100"
            >
              Help
            </Link>
            <form action={logout} className="hidden md:block">
              <button className="whitespace-nowrap text-sm text-neutral-500 transition-colors hover:text-neutral-900 dark:hover:text-neutral-100">
                Sign out
              </button>
            </form>
          </div>
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto max-w-6xl animate-fade-in px-4 py-4 outline-none sm:py-6"
        >
          {children}
        </main>
        <TabBar />
      </div>
      <ServiceWorker />
    </ShellProviders>
  );
}
