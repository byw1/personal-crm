import Link from 'next/link';
import { SecurityEvents } from '@/components/security-log';
import { Empty, Section, chipClass, linkButtonClass } from '@/components/ui';
import { db } from '@/server/db';
import { listSecurity, type SecurityGroup } from '@/server/model/security-log';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Security log' };

const PER_PAGE = 50;
const GROUPS: { id: SecurityGroup | null; label: string }[] = [
  { id: null, label: 'Everything' },
  { id: 'sign-in', label: 'Sign-ins' },
  { id: 'keys', label: 'Keys' },
  { id: 'exports', label: 'Exports' },
];

/** The whole security log, a page at a time. */
export default async function SecurityLogPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; page?: string }>;
}) {
  await requireUser();
  const sp = await searchParams;
  const group = GROUPS.find((g) => g.id && g.id === sp.show)?.id ?? undefined;
  const page = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const { events, more } = listSecurity(db(), {
    group,
    limit: PER_PAGE,
    offset: (page - 1) * PER_PAGE,
  });
  const href = (show: string | null | undefined, n = 1) => {
    const q = new URLSearchParams();
    if (show) q.set('show', show);
    if (n > 1) q.set('page', String(n));
    return `/settings/sign-in/activity${q.size ? `?${q}` : ''}`;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link href="/settings/sign-in" className={linkButtonClass}>
          ← Sign-in and devices
        </Link>
        <h2 className="mt-1 text-lg font-semibold">Security log</h2>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Who signed in, which keys were used and from where, and what was exported. Kept for a
          year, on this machine only.
        </p>
      </div>
      <nav aria-label="Show" className="flex flex-wrap gap-1.5">
        {GROUPS.map((g) => (
          <Link
            key={g.label}
            href={href(g.id)}
            aria-current={g.id === (group ?? null) ? 'page' : undefined}
            className={chipClass(g.id === (group ?? null))}
          >
            {g.label}
          </Link>
        ))}
      </nav>
      <Section title={GROUPS.find((g) => g.id === (group ?? null))!.label}>
        {events.length ? <SecurityEvents events={events} /> : <Empty>Nothing here yet.</Empty>}
      </Section>
      {page > 1 || more ? (
        <div className="flex justify-between">
          {page > 1 ? (
            <Link className={linkButtonClass} href={href(group, page - 1)}>
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          {more ? (
            <Link className={linkButtonClass} href={href(group, page + 1)}>
              Older →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
