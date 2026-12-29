import Link from 'next/link';
import { and, count, isNull, people } from '@crm/db';
import { allCircles } from '@/server/people';
import { db } from '@/server/db';
import { CircleEditor } from '@/components/circle-editor';
import { Section, quietButtonClass } from '@/components/ui';
import { cadenceSuggestions } from '@/server/model/cadence-fit';
import { CadenceFitList } from '@/components/smart-loop';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Circles' };

/** Cadence suggestions on the page. Using or keeping some brings up the next. */
const SHOW_FITS = 30;

/** Circles and how often to check in with each. Changing one moves everyone in it. */
export default async function CirclesPage() {
  await requireUser();
  const circles = allCircles();
  const counts = new Map(
    db()
      .select({ circleId: people.circleId, n: count() })
      .from(people)
      .where(and(isNull(people.deletedAt), isNull(people.archivedAt)))
      .groupBy(people.circleId)
      .all()
      .map((r) => [r.circleId, r.n]),
  );
  const fits = cadenceSuggestions(db(), new Date());
  const unsorted = counts.get(null) ?? 0;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Circles</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Put people in a circle instead of setting a cadence for each one. Today shows who’s due
          based on their circle. A person’s own “check in every” setting still wins.
        </p>
        <Link href="/circles/suggest" className={`${quietButtonClass} mt-3`}>
          Sort circles for me
        </Link>
      </header>
      <Section title="Your circles">
        <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {circles.map((c) => (
            <li key={c.id} className="py-3">
              <CircleEditor
                circle={{ id: c.id, name: c.name, color: c.color, cadenceDays: c.cadenceDays }}
                people={counts.get(c.id) ?? 0}
              />
            </li>
          ))}
        </ul>
      </Section>
      {unsorted > 0 ? (
        <p className="text-sm text-neutral-500">
          <Link href="/people?circle=none" className="font-medium hover:underline">
            {unsorted} {unsorted === 1 ? 'person isn’t' : 'people aren’t'} in a circle
          </Link>{' '}
          yet, so they won’t come up on Today.
        </p>
      ) : null}
      <Section id="fit" title="Cadences that fit">
        <p className="mb-2 text-sm text-neutral-500">
          How often you really talk to people, from the touches you’ve logged, next to how often
          their cadence asks. Using one sets that person’s own cadence; their circle stays the same.
        </p>
        <CadenceFitList
          total={fits.length}
          fits={fits.slice(0, SHOW_FITS).map((f) => ({
            personId: f.personId,
            name: f.name,
            days: f.days,
            usualGap: f.usualGap,
            touches: f.touches,
            current: f.current,
            direction: f.direction,
          }))}
        />
      </Section>
    </div>
  );
}
