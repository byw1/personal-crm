import Link from 'next/link';
import type { SearchKind } from '@crm/db';
import { db } from '@/server/db';
import { requireUser } from '@/server/session';
import { MARK, searchEverything, shortDay, type FoundItem } from '@/server/model/search';
import { Empty, PageHeader, buttonClass, chipClass, inputClass } from '@/components/ui';

export const metadata = { title: 'Search' };
export const dynamic = 'force-dynamic';

type Search = Promise<Record<string, string | string[] | undefined>>;

const GROUPS: { kind: SearchKind; title: string }[] = [
  { kind: 'person', title: 'People' },
  { kind: 'company', title: 'Companies' },
  { kind: 'field', title: 'Custom fields' },
  { kind: 'note', title: 'Notes' },
  { kind: 'touch', title: 'Calls and meetings' },
  { kind: 'reminder', title: 'Reminders' },
  { kind: 'email', title: 'Emails' },
  { kind: 'point', title: 'To bring up' },
];

/** How many of each kind on the first screen, and on a page of just one kind. */
const FEW = 5;
const MANY = 200;

/** Everything that mentions what's typed, grouped by what it is. ⌘K shows the first few. */
export default async function SearchPage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const q = one(sp.q).trim().slice(0, 200);
  const only = GROUPS.find((g) => g.kind === one(sp.kind))?.kind;

  // One more than shows, to know whether there's more to see.
  const groups = GROUPS.filter((g) => !only || g.kind === only)
    .map((g) => ({
      ...g,
      items: q
        ? searchEverything(db(), q, { kinds: [g.kind], limit: (only ? MANY : FEW) + 1 })
        : [],
    }))
    .filter((g) => g.items.length > 0);
  // Asked one kind at a time, each allows for typos on its own. If anything
  // matches as typed, drop the kinds that only came close.
  const sure = groups.some((g) => g.items.some((i) => i.match !== 'typo'));
  const shown = groups.filter((g) => !sure || g.items.some((i) => i.match !== 'typo'));
  const href = (kind?: string) =>
    `/search?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ''}`;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="Search"
        subtitle="People, companies, notes, calls and meetings, reminders, emails, things to bring up and custom fields."
      />
      <form action="/search" role="search" className="flex gap-2">
        {only ? <input type="hidden" name="kind" value={only} /> : null}
        <input
          type="search"
          name="q"
          defaultValue={q}
          key={q}
          autoFocus={!q}
          aria-label="Search everything"
          placeholder="A name, a topic, or both: “sarah pricing”"
          className={inputClass}
          data-page-search
        />
        <button className={buttonClass}>Search</button>
      </form>
      {q ? (
        <nav aria-label="Kind of result" className="flex flex-wrap gap-2">
          <Link href={href()} className={chipClass(!only)} aria-current={!only || undefined}>
            Everything
          </Link>
          {GROUPS.map((g) => (
            <Link
              key={g.kind}
              href={href(g.kind)}
              className={chipClass(only === g.kind)}
              aria-current={only === g.kind || undefined}
            >
              {g.title}
            </Link>
          ))}
        </nav>
      ) : null}
      {q && !sure && shown.length > 0 ? (
        <p className="text-sm text-neutral-500">Nothing matches “{q}” exactly. These are close.</p>
      ) : null}
      {q && shown.length === 0 ? (
        <Empty>
          Nothing mentions “{q}”. Try fewer words, or{' '}
          <Link href={`/people/meaning?q=${encodeURIComponent(q)}`} className="underline">
            search by meaning
          </Link>
          .
        </Empty>
      ) : null}
      {shown.map((g) => {
        const max = only ? MANY : FEW;
        return (
          <section key={g.kind} aria-labelledby={`found-${g.kind}`}>
            <div className="mb-1.5 flex items-baseline justify-between">
              <h2 id={`found-${g.kind}`} className="text-sm font-semibold">
                {g.title}
              </h2>
              {!only && g.items.length > max ? (
                <Link
                  href={href(g.kind)}
                  className="text-sm text-accent-700 hover:underline dark:text-accent-300"
                >
                  See all<span className="sr-only"> in {g.title}</span>
                </Link>
              ) : null}
            </div>
            <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-950">
              {g.items.slice(0, max).map((item) => (
                <Result key={item.id} item={item} />
              ))}
            </ul>
            {only && g.items.length > max ? (
              <p className="mt-2 text-sm text-neutral-500">
                Showing the best {MANY}. Add a word to narrow it down.
              </p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function Result({ item }: { item: FoundItem }) {
  return (
    <li>
      <Link
        href={item.href}
        data-nav-item
        className="block px-4 py-2.5 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-900"
      >
        <span className="line-clamp-2">
          <Marked text={item.text} />
        </span>
        {item.about || item.at ? (
          <span className="mt-0.5 block truncate text-xs text-neutral-500">
            {item.about ? <Marked text={item.about} /> : null}
            {item.about && item.at ? ' · ' : ''}
            {item.at ? shortDay(item.at) : null}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

/** The words that matched, in bold. */
function Marked({ text }: { text: string }) {
  return text.split(MARK[0]).map((part, i) => {
    if (i === 0) return part;
    const [hit, rest = ''] = part.split(MARK[1]);
    return (
      <span key={i}>
        <mark className="bg-transparent font-semibold text-inherit">{hit}</mark>
        {rest}
      </span>
    );
  });
}
