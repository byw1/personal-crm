import Link from 'next/link';
import { formatCount } from '@crm/core';
import { listCompanies } from '@/server/companies';
import { buttonClass, Empty, Tip, inputClass, quietButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Companies' };

const PAGE_SIZE = 100;

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; archived?: string; page?: string }>;
}) {
  await requireUser();
  const sp = await searchParams;
  const all = listCompanies({ q: sp.q, archived: sp.archived === '1' });
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const pageNo = Math.min(Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1), pages);
  const list = all.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE);
  const pageHref = (n: number) => {
    const q = new URLSearchParams();
    if (sp.q) q.set('q', sp.q);
    if (sp.archived) q.set('archived', sp.archived);
    if (n > 1) q.set('page', String(n));
    const s = q.toString();
    return s ? `/companies?${s}` : '/companies';
  };
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="sr-only">Companies</h1>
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
      {pages > 1 ? (
        <nav aria-label="Pages" className="mt-4 flex items-center gap-3 text-sm">
          {pageNo > 1 ? (
            <Link href={pageHref(pageNo - 1)} rel="prev" className={quietButtonClass}>
              ← Previous
            </Link>
          ) : null}
          <span className="text-neutral-500" aria-current="page">
            Page {pageNo} of {pages} · {formatCount(all.length)} companies
          </span>
          {pageNo < pages ? (
            <Link href={pageHref(pageNo + 1)} rel="next" className={quietButtonClass}>
              Next →
            </Link>
          ) : null}
        </nav>
      ) : null}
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
