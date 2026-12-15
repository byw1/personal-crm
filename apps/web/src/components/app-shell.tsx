import Link from 'next/link';
import { BRAND } from '@crm/brand';
import { logout } from '@/server/auth-actions';
import { NavLinks, TabBar } from './nav-links';
import { ShellProviders } from './shell/providers';
import { OpenPaletteButton } from './commands/provider';
import { ServiceWorker } from './shell/service-worker';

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
          className="sticky top-0 z-30 border-b border-neutral-200 bg-neutral-50/90 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/90"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-2.5">
            <Link href="/" className="shrink-0 text-sm font-semibold">
              {BRAND.name}
            </Link>
            <div className="hidden md:block">
              <NavLinks />
            </div>
            <OpenPaletteButton
              label="Search or jump to… ⌘K"
              className="ml-auto hidden w-64 items-center justify-between rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-500 dark:text-neutral-400 hover:border-neutral-400 md:flex dark:border-neutral-700 dark:bg-neutral-900"
            >
              <span>Search or jump to…</span>
              <kbd aria-hidden="true" className="font-sans text-xs">
                ⌘K
              </kbd>
            </OpenPaletteButton>
            {/* Phone: the tab bar has no room for Settings, so it sits up here. */}
            <Link
              href="/settings"
              aria-label="Settings"
              className="ml-auto flex h-9 w-9 items-center justify-center rounded-full text-lg text-neutral-500 hover:bg-neutral-100 md:hidden dark:hover:bg-neutral-900"
            >
              <span aria-hidden>⚙</span>
            </Link>
            <form action={logout} className="hidden md:block">
              <button className="text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
                Sign out
              </button>
            </form>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-4 outline-none sm:py-6">
          {children}
        </main>
        <TabBar />
      </div>
      <ServiceWorker />
    </ShellProviders>
  );
}
