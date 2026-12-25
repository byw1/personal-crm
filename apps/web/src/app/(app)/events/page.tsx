import Link from 'next/link';
import { shortDay, todayIn } from '@crm/core';
import { db } from '@/server/db';
import { aiFeatures } from '@/server/ai/runtime';
import {
  activeEvent,
  eventPeople,
  eventTagId,
  followUpQueue,
  listEvents,
} from '@/server/model/intake';
import {
  EndEventButton,
  EventQuickAdd,
  ResumeEventButton,
  StartEventForm,
} from '@/components/event-mode';
import { PageHeader, PersonLink, Section, linkButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Event mode' };

/**
 * Event mode: at a conference or meetup, add people as fast as you meet
 * them. Each one is tagged with the event; the morning after, the
 * Follow-ups page has a thank-you draft ready for each.
 */
export default async function EventsPage() {
  await requireUser();
  const d = db();
  const today = todayIn();
  const active = activeEvent(d);
  const met = active ? eventPeople(d, active) : [];
  const past = listEvents(d).filter((e) => e.endedAt);
  const queue = followUpQueue(d, today);
  const dueFor = (id: string) => queue.filter((q) => q.event?.id === id).length;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title={active ? `Event mode: ${active.name}` : 'Event mode'}
        subtitle={
          active
            ? `${met.length} ${met.length === 1 ? 'person' : 'people'} added so far. Everyone is tagged “${active.name}”.`
            : 'At a conference or meetup? Add people in seconds: a badge scan or a name and a few words.'
        }
        actions={active ? <EndEventButton id={active.id} /> : null}
      />

      {active ? (
        <>
          <Section title="Add someone you just met">
            <EventQuickAdd eventId={active.id} ai={aiFeatures().scan} />
          </Section>
          {met.length ? (
            <Section title="Met so far">
              <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {met.map((p) => (
                  <li key={p.id} className="py-2 text-sm">
                    <PersonLink id={p.id} name={p.name} />
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          {active.followUps ? (
            <p className="text-sm text-neutral-500">
              Thank-you drafts for everyone here will be on{' '}
              <Link href="/follow-ups" className="underline underline-offset-2">
                Follow-ups
              </Link>{' '}
              tomorrow morning.
            </p>
          ) : null}
        </>
      ) : (
        <Section title="Start an event">
          <StartEventForm />
        </Section>
      )}

      {past.length ? (
        <Section title="Past events">
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {past.map((e) => {
              const n = eventPeople(d, e).length;
              const due = dueFor(e.id);
              const tag = eventTagId(d, e);
              return (
                <li
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <span>
                    <span className="font-medium">{e.name}</span>
                    <span className="text-neutral-500">
                      {' '}
                      · {shortDay(e.startedOn)} · {n} {n === 1 ? 'person' : 'people'}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    {due ? (
                      <Link href={`/follow-ups?event=${e.id}`} className={linkButtonClass}>
                        {due} follow-up{due === 1 ? '' : 's'} due
                      </Link>
                    ) : null}
                    {tag && n ? (
                      <Link href={`/people?tag=${tag}`} className={linkButtonClass}>
                        People
                      </Link>
                    ) : null}
                    <ResumeEventButton id={e.id} />
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
