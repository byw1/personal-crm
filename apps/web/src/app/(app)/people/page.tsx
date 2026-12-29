import Link from 'next/link';
import { LoadSampleButton } from '@/components/onboarding';
import { personListRow } from '@/lib/person-row';
import { allCircles, allTags, cityCounts, filterFromQuery, pagePeople } from '@/server/people';
import { db } from '@/server/db';
import { listFields } from '@/server/model/fields';
import { allSmartLists } from '@/server/model/smart-lists';
import { cleanPeopleQuery, isFiltered, peopleHref, type PeopleQuery } from '@/lib/people-query';
import {
  Empty,
  EmptyState,
  accentButtonClass,
  buttonClass,
  inputClass,
  quietButtonClass,
} from '@/components/ui';
import { RulesBuilder } from '@/components/people-rules';
import { describeRules, parseRules } from '@/lib/people-rules';
import { PeopleList } from '@/components/people-list';
import { duplicateCount } from '@/server/model/duplicates';
import { SaveSmartList } from '@/components/smart-list-forms';
import { aiFeatures } from '@/server/ai/runtime';
import { requireUser } from '@/server/session';

export const metadata = { title: 'People' };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Rows per page: enough to scroll, small enough to stay quick on a phone. */
const PAGE_SIZE = 100;

const HEALTH_LABEL: Record<string, string> = { due: 'Overdue', soon: 'Due soon or overdue' };

export default async function PeoplePage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const raw = await searchParams;
  const query = cleanPeopleQuery(raw as Record<string, unknown>);
  const sp = Object.fromEntries(new URLSearchParams(query)) as PeopleQuery;

  const pageParam = Array.isArray(raw.page) ? raw.page[0] : raw.page;
  const requestedPage = Math.max(1, Number.parseInt(pageParam ?? '1', 10) || 1);
  const { people, total } = pagePeople(filterFromQuery(sp), {
    offset: (requestedPage - 1) * PAGE_SIZE,
    limit: PAGE_SIZE,
  });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageNo = Math.min(requestedPage, pages);
  const pageHref = (n: number) => {
    const q = new URLSearchParams(query);
    if (n > 1) q.set('page', String(n));
    return peopleHref(q.toString());
  };
  const circles = allCircles();
  const tags = allTags();
  const allCities = cityCounts(200);
  const cities = allCities.slice(0, 12);
  const rules = parseRules(sp.rules);
  const names = {
    circles: circles.map((c) => ({ id: c.id, name: c.name })),
    tags: tags.map((t) => ({ id: t.id, name: t.name })),
    fields: listFields(db()).map(({ id, name, kind, options }) => ({ id, name, kind, options })),
  };
  const lists = allSmartLists(db());
  const dupes = duplicateCount(db());
  const filtered = isFiltered(sp);
  // A saved list whose rules are being changed (Edit on Smart lists).
  const editing = lists.find((l) => l.id === raw.list && !l.builtIn);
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
  if (rules) chips.push({ label: describeRules(rules, names), href: href({ rules: undefined }) });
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
              {c.city} <span className="text-neutral-500 dark:text-neutral-400">{c.count}</span>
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
      <FilterGroup title="Tidy up">
        <FilterLink href="/import" active={false}>
          Import contacts
        </FilterLink>
        <FilterLink href="/people/duplicates" active={false}>
          Duplicates
          {dupes ? <span className="text-neutral-500 dark:text-neutral-400"> {dupes}</span> : null}
        </FilterLink>
        <FilterLink href="/data" active={false}>
          Export and capture
        </FilterLink>
      </FilterGroup>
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
        <p className="px-2 text-xs text-neutral-500 dark:text-neutral-400">
          <Link href="/trash" className="hover:underline">
            Trash
          </Link>
        </p>
      </aside>

      <section className="min-w-0">
        <h1 className="sr-only">{currentList?.name ?? 'People'}</h1>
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
          {aiFeatures().search ? (
            <Link
              href={sp.q ? `/people/ask?q=${encodeURIComponent(sp.q)}` : '/people/ask'}
              className="rounded-md px-2.5 py-2 text-xs text-neutral-500 hover:bg-neutral-100 sm:py-1 dark:hover:bg-neutral-900"
              title="Ask in plain words, with Claude"
            >
              ✨ Ask
            </Link>
          ) : null}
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
                className="inline-flex items-center gap-1 rounded-2xl bg-neutral-200 py-1 pl-3 pr-2 dark:bg-neutral-800"
              >
                {c.label} <span className="text-neutral-500">×</span>
              </Link>
            ))}
            {!currentList || !currentList.builtIn ? (
              <SaveSmartList
                key={query}
                query={query}
                suggestion={(currentList ?? editing)?.name ?? suggestion}
                updating={!!editing && !currentList}
              />
            ) : null}
          </div>
        ) : null}

        <div className="mb-3 text-sm">
          <RulesBuilder
            key={`${query} ${raw.edit === '1'}`}
            query={query}
            rules={rules}
            names={names}
            cities={allCities.map((c) => c.city)}
            listId={editing?.id}
            defaultOpen={raw.edit === '1'}
          />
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
            <EmptyState
              title="No one here yet"
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Link href="/import" className={accentButtonClass}>
                    Import from Apple, Google or LinkedIn
                  </Link>
                  <Link href="/people/new" className={quietButtonClass}>
                    Add someone by hand
                  </Link>
                  <LoadSampleButton />
                </div>
              }
            >
              Add the people you want to keep up with. Your contacts stay on your own Mac. Tip: on
              Today, type “Lunch with Sam from Acme” and they’re added with the touch logged.
            </EmptyState>
          )
        ) : (
          <PeopleList
            people={people.map(personListRow)}
            circles={circles.map((c) => ({ id: c.id, name: c.name }))}
            tags={tags.map((t) => ({ id: t.id, name: t.name }))}
            archived={sp.archived === '1'}
          />
        )}
        {pages > 1 ? (
          <nav aria-label="Pages" className="mt-4 flex items-center gap-3 text-sm">
            {pageNo > 1 ? (
              <Link href={pageHref(pageNo - 1)} rel="prev" className={quietButtonClass}>
                ← Previous
              </Link>
            ) : null}
            <span className="text-neutral-500" aria-current="page">
              Page {pageNo} of {pages}
            </span>
            {pageNo < pages ? (
              <Link href={pageHref(pageNo + 1)} rel="next" className={quietButtonClass}>
                Next →
              </Link>
            ) : null}
          </nav>
        ) : null}
        <p className="mt-3 text-xs text-neutral-500">
          {pages > 1
            ? `${(pageNo - 1) * PAGE_SIZE + 1}–${(pageNo - 1) * PAGE_SIZE + people.length} of ${total.toLocaleString('en-US')} people`
            : `${total} ${total === 1 ? 'person' : 'people'}`}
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
