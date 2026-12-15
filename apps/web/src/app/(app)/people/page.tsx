import Link from 'next/link';
import { initials, timeAgo } from '@crm/core';
import { allCircles, allTags, cityCounts, listPeople } from '@/server/people';
import { db } from '@/server/db';
import { allSmartLists } from '@/server/model/smart-lists';
import { cleanPeopleQuery, isFiltered, peopleHref, type PeopleQuery } from '@/lib/people-query';
import { Avatar, CircleBadge, Empty, HealthDot, buttonClass, inputClass } from '@/components/ui';
import { SaveSmartList } from '@/components/smart-list-forms';

export const metadata = { title: 'People' };

type Search = Promise<Record<string, string | string[] | undefined>>;

const HEALTH_LABEL: Record<string, string> = { due: 'Overdue', soon: 'Due soon or overdue' };

export default async function PeoplePage({ searchParams }: { searchParams: Search }) {
  const raw = await searchParams;
  const query = cleanPeopleQuery(raw as Record<string, unknown>);
  const sp = Object.fromEntries(new URLSearchParams(query)) as PeopleQuery;

  const people = listPeople({
    q: sp.q,
    circleId: sp.circle,
    tagId: sp.tag,
    city: sp.city,
    companyId: sp.company,
    archived: sp.archived === '1',
    starred: sp.starred === '1',
    health: sp.health === 'due' || sp.health === 'soon' ? sp.health : undefined,
    touched: sp.touched === 'never' ? 'never' : undefined,
    addedWithinDays: sp.added ? Number.parseInt(sp.added, 10) || undefined : undefined,
    sort: (['recent', 'due', 'added'] as const).find((s) => s === sp.sort),
  });
  const circles = allCircles();
  const tags = allTags();
  const cities = cityCounts(12);
  const lists = allSmartLists(db());
  const filtered = isFiltered(sp);
  const currentList = lists.find((l) => cleanPeopleQuery(l.query) === query);

  const href = (patch: Partial<Record<keyof PeopleQuery, string | undefined>>) =>
    peopleHref(cleanPeopleQuery({ ...sp, ...patch }));

  // What's narrowing the list, as removable chips.
  const chips: { label: string; href: string }[] = [];
  if (sp.q) chips.push({ label: `“${sp.q}”`, href: href({ q: undefined }) });
  if (sp.circle)
    chips.push({
      label:
        sp.circle === 'none'
          ? 'No circle'
          : (circles.find((c) => c.id === sp.circle)?.name ?? 'Circle'),
      href: href({ circle: undefined }),
    });
  if (sp.tag)
    chips.push({
      label: `#${tags.find((t) => t.id === sp.tag)?.name ?? 'tag'}`,
      href: href({ tag: undefined }),
    });
  if (sp.city) chips.push({ label: sp.city, href: href({ city: undefined }) });
  if (sp.company) chips.push({ label: 'At a company', href: href({ company: undefined }) });
  if (sp.starred) chips.push({ label: 'Starred', href: href({ starred: undefined }) });
  if (sp.health)
    chips.push({ label: HEALTH_LABEL[sp.health] ?? 'Due', href: href({ health: undefined }) });
  if (sp.touched) chips.push({ label: 'Never in touch', href: href({ touched: undefined }) });
  if (sp.added) chips.push({ label: `Added ≤ ${sp.added} days`, href: href({ added: undefined }) });
  if (sp.archived) chips.push({ label: 'Archived', href: href({ archived: undefined }) });

  const suggestion = chips.map((c) => c.label.replace(/[“”#]/g, '')).join(', ');

  const listLinks = lists.map((l) => (
    <FilterLink key={l.id} href={peopleHref(l.query)} active={currentList?.id === l.id}>
      {l.name}
    </FilterLink>
  ));

  const filterGroups = (
    <>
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
          href={href({ starred: sp.starred ? undefined : '1' })}
          active={sp.starred === '1'}
        >
          Starred
        </FilterLink>
        <FilterLink
          href={href({ health: sp.health === 'due' ? undefined : 'due' })}
          active={sp.health === 'due'}
        >
          Overdue
        </FilterLink>
        <FilterLink
          href={href({ archived: sp.archived ? undefined : '1' })}
          active={sp.archived === '1'}
        >
          Archived
        </FilterLink>
      </FilterGroup>
    </>
  );

  return (
    <div className="grid gap-4 md:grid-cols-[13rem_1fr] md:gap-6">
      {/* Desktop: filters in a sidebar. */}
      <aside className="hidden space-y-5 text-sm md:block">
        <Link href="/people/new" className={`${buttonClass} w-full`}>
          New person
        </Link>
        <FilterGroup title="Lists" action={<Link href="/lists">Edit</Link>}>
          {listLinks}
        </FilterGroup>
        {filterGroups}
        <p className="px-2 text-xs text-neutral-400">
          <Link href="/trash" className="hover:underline">
            Trash
          </Link>
        </p>
      </aside>

      <section className="min-w-0">
        {/* Phone: smart lists as a swipeable row, filters folded away. */}
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 text-sm md:hidden">
          {lists.map((l) => (
            <Link
              key={l.id}
              href={peopleHref(l.query)}
              aria-current={currentList?.id === l.id ? 'page' : undefined}
              className={`shrink-0 rounded-full border px-3 py-1.5 ${
                currentList?.id === l.id
                  ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900'
                  : 'border-neutral-300 dark:border-neutral-700'
              }`}
            >
              {l.name}
            </Link>
          ))}
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <form action="/people" className="min-w-0 flex-1" role="search">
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
              data-page-search
              enterKeyHint="search"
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
                className={`rounded-md px-2.5 py-2 sm:py-1 ${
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

        <details className="mb-3 text-sm md:hidden">
          <summary className="cursor-pointer select-none py-1 text-neutral-600 dark:text-neutral-400">
            Filters
          </summary>
          <div className="mt-2 space-y-4">{filterGroups}</div>
        </details>

        {chips.length > 0 ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            {chips.map((c) => (
              <Link
                key={c.label}
                href={c.href}
                aria-label={`Remove filter ${c.label}`}
                className="inline-flex items-center gap-1 rounded-full bg-neutral-200 py-1 pl-3 pr-2 dark:bg-neutral-800"
              >
                {c.label} <span className="text-neutral-500">×</span>
              </Link>
            ))}
            {!currentList || !currentList.builtIn ? (
              <SaveSmartList query={query} suggestion={currentList?.name ?? suggestion} />
            ) : null}
          </div>
        ) : null}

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
          <ul className="-mx-4 divide-y divide-neutral-200 overflow-hidden border-y border-neutral-200 bg-white sm:mx-0 sm:rounded-xl sm:border dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            {people.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/people/${p.id}`}
                  data-nav-item
                  className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50 focus:bg-neutral-50 dark:hover:bg-neutral-800/50 dark:focus:bg-neutral-800/50"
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
                        ' '}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="hidden sm:block">
                      <CircleBadge circle={p.circle} />
                    </span>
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
          <span className="hidden md:inline"> · j / k to move, ↵ to open</span>
        </p>
      </section>
    </div>
  );
}

function FilterGroup({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className="mb-1 flex items-center justify-between px-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {title}
        {action ? (
          <span className="font-normal normal-case tracking-normal hover:underline">{action}</span>
        ) : null}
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
      className={`rounded-md px-2.5 py-1.5 md:px-2 md:py-1 ${
        active
          ? 'bg-neutral-200 font-medium dark:bg-neutral-800'
          : 'bg-neutral-100 hover:bg-neutral-200 md:bg-transparent md:hover:bg-neutral-100 dark:bg-neutral-900 md:dark:bg-transparent dark:hover:bg-neutral-900'
      }`}
    >
      {children}
    </Link>
  );
}
