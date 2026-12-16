import Link from 'next/link';
import type { Database } from '@crm/db';
import { activeEvent, eventPeople, followUpQueue } from '@/server/model/intake';

const cardClass =
  'flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:bg-neutral-800';

/**
 * Today's cards for intake: the event that's on (tap to keep adding people)
 * and the follow-up drafts that are due, grouped by event, e.g. "Follow up
 * with 6 people from Config", the morning after.
 */
export function IntakeTodayCards({ db, today }: { db: Database; today: string }) {
  const ev = activeEvent(db);
  const due = followUpQueue(db, today);
  const byEvent = new Map<string, { name: string; n: number }>();
  for (const q of due) {
    if (!q.event) continue;
    const g = byEvent.get(q.event.id) ?? { name: q.event.name, n: 0 };
    g.n++;
    byEvent.set(q.event.id, g);
  }
  const other = due.filter((q) => !q.event).length;
  if (!ev && due.length === 0) return null;
  const n = ev ? eventPeople(db, ev).length : 0;
  return (
    <div className="space-y-2">
      {ev ? (
        <Link href="/events" className={cardClass}>
          <span>
            <span className="font-medium">Event mode is on: </span>
            {ev.name}, {n} {n === 1 ? 'person' : 'people'} added
          </span>
          <span className="text-neutral-500">Add someone →</span>
        </Link>
      ) : null}
      {[...byEvent].map(([id, g]) => (
        <Link key={id} href={`/follow-ups?event=${id}`} className={cardClass}>
          <span>
            <span className="font-medium">
              Follow up with {g.n} {g.n === 1 ? 'person' : 'people'}
            </span>{' '}
            from {g.name}
          </span>
          <span className="text-neutral-500">Drafts ready →</span>
        </Link>
      ))}
      {other ? (
        <Link href="/follow-ups" className={cardClass}>
          <span>
            <span className="font-medium">
              {other} follow-up{other === 1 ? '' : 's'}
            </span>{' '}
            for people you met recently
          </span>
          <span className="text-neutral-500">Drafts ready →</span>
        </Link>
      ) : null}
    </div>
  );
}
