import Link from 'next/link';
import { BRAND } from '@crm/brand';
import { logout } from '@/server/auth-actions';
import { NavLinks } from './nav-links';

/** The frame around every signed-in page: name, sections, search, sign out. */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-neutral-50/90 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/90">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-2.5">
          <Link href="/people" className="shrink-0 text-sm font-semibold">
            {BRAND.name}
          </Link>
          <NavLinks />
          <form action="/people" className="ml-auto hidden w-64 sm:block" role="search">
            <input
              name="q"
              type="search"
              placeholder="Search people…"
              aria-label="Search people"
              className="block w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900"
            />
          </form>
          <Link
            href="/settings/sign-in"
            className="ml-auto text-sm text-neutral-500 hover:text-neutral-900 sm:ml-0 dark:hover:text-neutral-100"
          >
            Security
          </Link>
          <form action={logout}>
            <button className="text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
