import Link from 'next/link';
import { formatCount } from '@crm/core';
import { db } from '@/server/db';
import { duplicateCandidates } from '@/server/model/duplicates';
import { dismissDuplicateAction } from '@/server/data-actions';
import { Empty, buttonClass, linkButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Duplicates' };

/** Pairs shown at once; merging or dismissing brings up the next ones. */
const SHOW = 50;

export default async function DuplicatesPage() {
  await requireUser();
  const all = duplicateCandidates(db());
  const pairs = all.slice(0, SHOW);
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/people" className={linkButtonClass}>
        ← People
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Possible duplicates</h1>
      <p className="mb-6 mt-1 text-sm text-neutral-500">
        People who share an email, phone or profile, or have the same full name. Merging keeps
        everything from both: details, notes, touches, dates and tags.
        {all.length > SHOW ? ` Showing ${SHOW} of ${formatCount(all.length)}.` : ''}
      </p>
      {pairs.length === 0 ? (
        <Empty>No duplicates. Everyone is in here once.</Empty>
      ) : (
        <ul className="space-y-3">
          {pairs.map((p) => (
            <li
              key={`${p.a}|${p.b}`}
              className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                {p.people.map((side) => (
                  <div key={side.id} className="min-w-0">
                    <Link href={`/people/${side.id}`} className="font-medium hover:underline">
                      {side.name}
                    </Link>
                    <p className="truncate text-xs text-neutral-500">
                      {side.details.join(' · ') || 'No details'}
                    </p>
                  </div>
                ))}
              </div>
              <p
                className={`mt-2 text-xs ${p.strength === 'strong' ? 'text-amber-700 dark:text-amber-400' : 'text-neutral-500'}`}
              >
                {p.reasons.join(' · ')}
              </p>
              <div className="mt-3 flex items-center gap-3">
                <Link href={`/people/merge?keep=${p.a}&drop=${p.b}`} className={buttonClass}>
                  Review and merge
                </Link>
                <form action={dismissDuplicateAction}>
                  <input type="hidden" name="a" value={p.a} />
                  <input type="hidden" name="b" value={p.b} />
                  <button className={linkButtonClass}>Not the same person</button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
