import { BRAND } from '@crm/brand';
import { APP_VERSION } from '@crm/db';
import { logout } from '@/server/auth-actions';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await requireUser();
  return (
    <main className="mx-auto max-w-2xl p-8">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{BRAND.name}</h1>
        <form action={logout}>
          <button className="text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
            Sign out
          </button>
        </form>
      </header>
      <p className="mt-10 text-neutral-600 dark:text-neutral-400">
        Signed in as {user.name ?? user.email}. People and companies arrive in the next update.
      </p>
      <p className="mt-2 text-xs text-neutral-400">Version {APP_VERSION}</p>
    </main>
  );
}
