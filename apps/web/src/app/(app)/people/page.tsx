import Link from 'next/link';
import { initials, timeAgo } from '@crm/core';
import { allCircles, allTags, cityCounts, listPeople } from '@/server/people';
import { Avatar, CircleBadge, Empty, HealthDot, buttonClass, inputClass } from '@/components/ui';

export const metadata = { title: 'People' };

type Search = Promise<Record<string, string | undefined>>;

export default async function PeoplePage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const filter = {
    q: sp.q,
    circleId: sp.circle,
    tagId: sp.tag,
    city: sp.city,
    archived: sp.archived === '1',
    sort: (sp.sort as 'name' | 'recent' | 'due' | undefined) ?? undefined,
  };
  const people = listPeople(filter);
  const circles = allCircles();
  const tags = allTags();
  const cities = cityCounts(12);
  const filtered = !!(sp.q || sp.circle || sp.tag || sp.city || sp.archived);

  const href = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) next.set(k, v);
    const s = next.toString();
    return s ? `/people?${s}` : '/people';
  };

  return (
    <div className="grid gap-6 md:grid-cols-[13rem_1fr]">
      <aside className="space-y-5 text-sm">
        <Link href="/people/new" className={`${buttonClass} w-full`}>
          New person
        </Link>
        <FilterGroup title="Circles">
          <FilterLink href={href({ circle: undefined })} active={!sp.circle}>
            Everyone
          </FilterLink>
          {circles.map((c) => (
            <FilterLink key={c.id} href={href({ circle: c.id })} active={sp.circle === c.id}>
              {c.name}
            </FilterLink>
          ))}
          <FilterLink href={href({ circle: 'none' })} active={sp.circle === 'none'}>
            No circle
          </FilterLink>
        </FilterGroup>
        {cities.length > 0 ? (
          <FilterGroup title="Where they live">
            {cities.map((c) => (
              <FilterLink
                key={c.city}
                href={href({ city: sp.city === c.city ? undefined : c.city })}
                active={sp.city?.toLowerCase() === c.city.toLowerCase()}
              >
                {c.city} <span className="text-neutral-400">{c.count}</span>
              </FilterLink>
            ))}
          </FilterGroup>
        ) : null}
        {tags.length > 0 ? (
          <FilterGroup title="Tags">
            {tags.map((t) => (
              <FilterLink
                key={t.id}
                href={href({ tag: sp.tag === t.id ? undefined : t.id })}
                active={sp.tag === t.id}
              >
                {t.name}
              </FilterLink>
            ))}
          </FilterGroup>
        ) : null}
        <FilterGroup title="Show">
          <FilterLink
            href={href({ archived: sp.archived ? undefined : '1' })}
            active={sp.archived === '1'}
          >
            Archived
          </FilterLink>
        </FilterGroup>
      </aside>

      <section>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <form action="/people" className="flex-1" role="search">
            {Object.entries(sp)
              .filter(([k, v]) => k !== 'q' && v)
              .map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
            <input
              name="q"
              type="search"
              defaultValue={sp.q}
              placeholder="Name, email, company, city, anything…"
              className={inputClass}
              aria-label="Search people"
            />
          </form>
          <div className="flex gap-1 text-xs">
            {[
              ['name', 'A–Z'],
              ['recent', 'Recent'],
              ['due', 'Due'],
            ].map(([k, label]) => (
              <Link
                key={k}
                href={href({ sort: k === 'name' ? undefined : k })}
                className={`rounded-md px-2 py-1 ${
                  (sp.sort ?? 'name') === k
                    ? 'bg-neutral-200 dark:bg-neutral-800'
                    : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                }`}
              >
                {label}
              </Link>
            ))}
          </div>
        </div>

        {people.length === 0 ? (
          filtered ? (
            <Empty>
              Nobody matches.{' '}
              <Link href="/people" className="underline">
                Clear filters
              </Link>
            </Empty>
          ) : (
            <div className="rounded-xl border border-dashed border-neutral-300 p-10 text-center dark:border-neutral-700">
              <p className="font-medium">No one here yet</p>
              <p className="mt-1 text-sm text-neutral-500">
                Add the people you want to keep up with.
              </p>
              <Link href="/people/new" className={`${buttonClass} mt-4`}>
                Add your first person
              </Link>
            </div>
          )
        ) : (
          <ul className="divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            {people.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/people/${p.id}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
                >
                  <Avatar initials={initials(p)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{p.name}</span>
                      {p.starred ? <span aria-label="Starred">★</span> : null}
                      <HealthDot health={p.health} />
                    </div>
                    <p className="truncate text-sm text-neutral-500">
                      {[
                        p.title && p.company
                          ? `${p.title} at ${p.company.name}`
                          : (p.company?.name ?? p.title),
                        p.city,
                      ]
                        .filter(Boolean)
                        .join(' · ') ||
                        p.summary ||
                        ' '}
                    </p>
                  </div>
                  <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                    <CircleBadge circle={p.circle} />
                    <span className="text-xs text-neutral-400">
                      {p.lastTouchAt ? timeAgo(p.lastTouchAt) : 'No touches yet'}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-neutral-400">
          {people.length} {people.length === 1 ? 'person' : 'people'}
          {sp.sort === 'due' ? ' · most overdue first' : ''}
        </p>
      </section>
    </div>
  );
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {title}
      </h3>
      <div className="flex flex-wrap gap-1 md:flex-col md:gap-0">{children}</div>
    </div>
  );
}

function FilterLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`rounded-md px-2 py-1 ${active ? 'bg-neutral-200 font-medium dark:bg-neutral-800' : 'hover:bg-neutral-100 dark:hover:bg-neutral-900'}`}
    >
      {children}
    </Link>
  );
}
