import Link from 'next/link';
import { listCompanies } from '@/server/companies';
import { buttonClass, Empty, Tip, inputClass } from '@/components/ui';

export const metadata = { title: 'Companies' };

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; archived?: string }>;
}) {
  const sp = await searchParams;
  const list = listCompanies({ q: sp.q, archived: sp.archived === '1' });
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center gap-2">
        <form action="/companies" className="flex-1" role="search">
          <input
            name="q"
            type="search"
            defaultValue={sp.q}
            placeholder="Search companies…"
            className={inputClass}
            data-page-search
            aria-label="Search companies"
          />
        </form>
        <Link href="/companies/new" className={buttonClass}>
          New company
        </Link>
      </div>
      {list.length === 0 ? (
        sp.q ? (
          <Empty>No companies match.</Empty>
        ) : (
          <Tip tip="No companies yet. One is added whenever you give someone a job (“Sam from Acme” in quick capture counts), or add one here." />
        )
      ) : (
        <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
          {list.map((c) => (
            <li key={c.id}>
              <Link
                href={`/companies/${c.id}`}
                data-nav-item
                className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{c.name}</div>
                  <p className="truncate text-sm text-neutral-500">
                    {[c.domain, c.city, c.summary].filter(Boolean).join(' · ') || ' '}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-neutral-500">
                  {c.peopleCount} {c.peopleCount === 1 ? 'person' : 'people'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs">
        <Link
          href={sp.archived ? '/companies' : '/companies?archived=1'}
          className="text-neutral-500 hover:underline"
        >
          {sp.archived ? 'Back to current companies' : 'Show archived'}
        </Link>
      </p>
    </div>
  );
}
