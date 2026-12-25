import Link from 'next/link';
import { formatCount } from '@crm/core';
import { db } from '@/server/db';
import { reviewQueue, reviewStatus } from '@/server/model/today';
import { WeeklyReview } from '@/components/review';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Weekly review' };

/** Step through everyone due or nearly due: done, snooze or skip on each. */
export default async function ReviewPage() {
  await requireUser();
  const now = new Date();
  const { queue, more } = reviewQueue(db(), now);
  const status = reviewStatus(db(), now);
  return (
    <div className="space-y-6">
      <header className="mx-auto flex max-w-xl items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Weekly review</h1>
          <p className="text-sm text-neutral-500">
            {status.daysSince === null
              ? 'Your first review.'
              : status.daysSince === 0
                ? 'Last finished today.'
                : `Last finished ${status.daysSince} day${status.daysSince === 1 ? '' : 's'} ago.`}
            {more > 0
              ? ` The ${queue.length} most overdue now; ${formatCount(more)} more next time.`
              : ''}
          </p>
        </div>
        <Link href="/" className="text-sm text-neutral-500 hover:underline">
          Back to Today
        </Link>
      </header>
      <WeeklyReview queue={queue} />
    </div>
  );
}
