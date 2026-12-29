import Link from 'next/link';
import { logout } from '@/server/auth-actions';
import { SettingsTabs } from './settings-tabs';

export const metadata = { title: 'Settings' };

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl md:max-w-5xl">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
        <SettingsTabs />
        <div className="min-w-0">{children}</div>
      </div>
      {/* The odds and ends people look for here. */}
      <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-neutral-200 pt-4 text-sm dark:border-neutral-800">
        <Link href="/data" className="text-neutral-600 hover:underline dark:text-neutral-400">
          Import & export
        </Link>
        <Link href="/trash" className="text-neutral-600 hover:underline dark:text-neutral-400">
          Trash
        </Link>
        <Link href="/help" className="text-neutral-600 hover:underline dark:text-neutral-400">
          Help
        </Link>
        <form action={logout} className="ml-auto">
          <button className="text-neutral-600 hover:underline dark:text-neutral-400">
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
