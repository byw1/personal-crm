import Link from 'next/link';
import { and, inArray, isNull, people } from '@crm/db';
import { fullName, todayIn } from '@crm/core';
import { db } from '@/server/db';
import { aiFeatures } from '@/server/ai/runtime';
import { loadMeeting, meetingsToDebrief } from '@/server/model/debrief';
import { DebriefFlow } from '@/components/debrief';
import { PageHeader, Section } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Debrief' };
export const dynamic = 'force-dynamic';

type Search = Promise<Record<string, string | string[] | undefined>>;

function when(d: string | null) {
  if (!d) return '';
  return new Date(d).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Say how it went. After a dinner, a call or a meeting: talk (or type, or
 * paste the meeting's transcript) and it's sorted into a touch, notes,
 * talking points and reminders for each person, for you to check and save.
 * `?meeting=` opens on a calendar meeting or sent-in notes (the "How did it
 * go?" notification lands here); `?person=` starts with someone picked.
 */
export default async function DebriefPage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const d = db();
  const meetingId = one(sp.meeting);
  const meeting = meetingId ? loadMeeting(d, meetingId) : null;
  const personIds = [sp.person ?? []].flat().map(String).slice(0, 20);
  const initialPeople = personIds.length
    ? d
        .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
        .from(people)
        .where(and(inArray(people.id, personIds), isNull(people.deletedAt)))
        .all()
        .map((p) => ({ id: p.id, name: fullName(p) }))
    : [];
  const waiting = meeting ? [] : meetingsToDebrief(d);
  const mode =
    meeting?.kind === 'transcript' || one(sp.mode) === 'transcript' ? 'transcript' : 'voice';

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Debrief"
        subtitle="Just saw someone? Say how it went. It becomes notes, reminders and things to bring up next time, for each person."
      />
      {meetingId && !meeting ? (
        <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
          That meeting isn’t here any more. You can still debrief below.
        </p>
      ) : null}
      <DebriefFlow
        key={meeting?.id ?? 'new'}
        meeting={meeting}
        initialPeople={initialPeople}
        initialMode={mode}
        ai={aiFeatures().debrief}
        today={todayIn()}
      />
      {waiting.length ? (
        <Section title={`Waiting for a debrief · ${waiting.length}`}>
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {waiting.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.title}</p>
                  <p className="truncate text-xs text-neutral-500">
                    {[
                      m.kind === 'transcript' ? 'Meeting notes' : when(m.end),
                      m.people.map((p) => p.name).join(', '),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <Link
                  href={`/debrief?meeting=${m.id}`}
                  className="shrink-0 text-neutral-500 hover:underline"
                >
                  {m.kind === 'transcript' ? 'Sort' : 'Debrief'} →
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
