import Link from 'next/link';
import { db } from '@/server/db';
import { allSmartLists } from '@/server/model/smart-lists';
import { filterFromQuery, pagePeople } from '@/server/people';
import { deleteSmartListAction } from '@/server/shell-actions';
import { peopleHref, parsePeopleQuery } from '@/lib/people-query';
import { Tip, buttonClass, linkButtonClass } from '@/components/ui';
import { UndoButton } from '@/components/shell/toast';
import { RenameSmartList } from '@/components/smart-list-forms';
import { PageCommands } from '@/components/commands/page-commands';
import { logout } from '@/server/auth-actions';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Smart lists' };

/** Count matches the same way the People screen filters. */
function countFor(query: string): number {
  return pagePeople(filterFromQuery(parsePeopleQuery(query)), { offset: 0, limit: 0 }).total;
}

export default async function ListsPage() {
  await requireUser();
  const lists = allSmartLists(db());
  const saved = lists.filter((l) => !l.builtIn);
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageCommands
        id="lists"
        commands={lists.map((l) => ({
          id: l.id,
          title: `Open list: ${l.name}`,
          group: 'Lists',
          href: peopleHref(l.query),
        }))}
      />
      <div>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Smart lists</h1>
          <Link href="/people?edit=1" className={buttonClass}>
            New smart list
          </Link>
        </div>
        <p className="mt-1 text-sm text-neutral-500">
          Lists that keep themselves up to date, like “in Austin or Dallas, and not texted in 60
          days”.
        </p>
      </div>
      <ul className="-mx-4 divide-y divide-neutral-200 border-y border-neutral-200 bg-white sm:mx-0 sm:rounded-xl sm:border dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
        {lists.map((l) => (
          <li key={l.id} className="flex items-center gap-3 px-4 py-3">
            <Link href={peopleHref(l.query)} data-nav-item className="min-w-0 flex-1">
              <span className="font-medium">{l.name}</span>
              <span className="ml-2 text-sm text-neutral-500">{countFor(l.query)}</span>
            </Link>
            {l.builtIn ? (
              <span className="text-xs text-neutral-500 dark:text-neutral-400">Built in</span>
            ) : (
              <div className="flex shrink-0 items-center gap-3">
                <Link
                  href={`${peopleHref(l.query)}&list=${l.id}&edit=1`}
                  aria-label={`Edit the rules of ${l.name}`}
                  className={linkButtonClass}
                >
                  Edit
                </Link>
                <RenameSmartList id={l.id} name={l.name} />
                <UndoButton
                  action={deleteSmartListAction.bind(null, l.id)}
                  className={`${linkButtonClass} hover:text-red-600`}
                >
                  Delete
                </UndoButton>
              </div>
            )}
          </li>
        ))}
      </ul>
      {saved.length === 0 ? (
        <Tip
          tip={
            <>
              You haven’t saved any lists of your own yet. Filter{' '}
              <Link href="/people" className="underline">
                People
              </Link>{' '}
              or press New smart list, then save it; it shows up here and in ⌘K.
            </>
          }
        />
      ) : null}
      <div className="flex items-center justify-between text-sm">
        <Link href="/trash" className="text-neutral-500 hover:underline">
          Trash →
        </Link>
        <form action={logout} className="md:hidden">
          <button className="text-neutral-500 hover:underline">Sign out</button>
        </form>
      </div>
    </div>
  );
}
