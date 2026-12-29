import Link from 'next/link';
import { Suspense } from 'react';
import { count, isNull, people } from '@crm/db';
import {
  formatDate,
  formatDayRange,
  formatDaysAway,
  formatMonthDay,
  ageOn,
  timeAgo,
  todayIn,
} from '@crm/core';
import { db } from '@/server/db';
import {
  duePeople,
  dueReminders,
  recentActivity,
  reviewStatus,
  upcomingDates,
} from '@/server/model/today';
import { pendingCounts } from '@/server/model/sync';
import { meetingsToDebrief } from '@/server/model/debrief';
import { MeetingsToDebrief } from '@/components/debrief-today';
import { tripsSoon } from '@/server/model/network';
import { waitingOnYou } from '@/server/model/messages';
import { WaitingList } from '@/components/messages';
import { unansweredEmails } from '@/server/model/email';
import { savedPlan } from '@/server/model/plan';
import { AddReminderForm, DueList, ReminderList } from '@/components/check-in';
import { UnfinishedDrafts } from '@/components/drafts';
import { QuickCapture } from '@/components/quick-capture';
import { claudeReach } from '@/server/claude-reach';
import { promptText } from '@/lib/claude-prompts';
import { AskClaude } from '@/components/ask-claude';
import {
  EmptyState,
  Section,
  Tip,
  accentButtonClass,
  buttonClass,
  quietButtonClass,
} from '@/components/ui';
import { onboardingState } from '@/server/model/onboarding';
import { SampleBanner, Tour, WelcomeCard } from '@/components/onboarding';
import { isOverloaded } from '@crm/core/shared';
import { defaultLoopDay, listOpenLoops, scanOpenLoops } from '@/server/model/loops';
import { loopSettings } from '@/server/model/loop-settings';
import { HORIZON, planEvenOut } from '@/server/model/load';
import { EvenOutCard, OpenLoops } from '@/components/smart-loop';
import { IntakeTodayCards } from '@/components/intake-today';
import { NewDeviceCard } from '@/components/security-log';
import { signInsToReview } from '@/server/model/security-log';
import { currentSessionId, requireUser } from '@/server/session';

export const metadata = { title: 'Today' };

const SHOW_DUE = 8;
/** People who texted or called and haven't heard back, before "See all". */
const SHOW_WAITING = 5;

const quietLink =
  'text-sm text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline dark:hover:text-neutral-100';
/** Reminders shown before "Show all": a long overdue backlog shouldn't make Today slow. */
const SHOW_REMINDERS = 20;

const TOUCH_VERB: Record<string, string> = {
  meet: 'Met',
  call: 'Called',
  text: 'Texted',
  video: 'Video call with',
  email: 'Emailed',
  social: 'Social with',
  other: 'Touched base with',
};

const plain = (body: string) => body.replace(/@\[([^\]\n]+)\]\([^)]+\)/g, '@$1');

function greeting(now: Date) {
  const h = now.getHours();
  return h < 5
    ? 'Good evening'
    : h < 12
      ? 'Good morning'
      : h < 18
        ? 'Good afternoon'
        : 'Good evening';
}

/** The home screen: who to check in with, what's due, what's coming up. */
export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const now = new Date();
  const today = todayIn();
  const d = db();

  const total = d.select({ n: count() }).from(people).where(isNull(people.deletedAt)).get()?.n ?? 0;
  // Read once: who's due, who's nearly due, and what evening out would move.
  const upcoming = duePeople(d, now, { soon: true, withinDays: HORIZON });
  const due = upcoming.filter((p) => p.health === 'due');
  const soon = upcoming.filter((p) => p.health === 'soon');
  const reminders = dueReminders(d, today);
  const dates = upcomingDates(d, today, 14);
  const trips = tripsSoon(d, today);
  const recent = recentActivity(d, now, 7, 8);
  const review = reviewStatus(d, now);
  const showAll = sp.due === 'all';
  const suggestions = pendingCounts(d);
  const toDebrief = meetingsToDebrief(d, now).slice(0, 4);
  const waiting = waitingOnYou(d, now, { limit: SHOW_WAITING + 1 });
  const unanswered = unansweredEmails(d, { now, days: 14, limit: 100 }).length;
  const onboarding = onboardingState(d);
  const plan = savedPlan(d, today);
  const showWelcome = !onboarding.welcomeDismissed && (total === 0 || onboarding.sample.loaded);
  const loop = loopSettings(d);
  if (loop.findLoops) {
    // Reads only what's new since the last look; never let it break Today.
    try {
      scanOpenLoops(d, now, today);
    } catch (err) {
      console.error('[loops] scan failed:', err);
    }
  }
  const loops = loop.findLoops ? listOpenLoops(d, { limit: 8 }) : [];
  const evenOut = isOverloaded(due.length, loop.perDay)
    ? planEvenOut(d, now, today, loop.perDay, upcoming)
    : null;
  const claude = claudeReach();

  return (
    <div className="space-y-6">
      <Suspense>
        <Tour />
      </Suspense>
      <NewDeviceCard events={signInsToReview(d, await currentSessionId(), now)} />
      <header data-tour="today" className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {/* Two-tone title: the greeting, then the date in grey. */}
          <h1 className="text-3xl font-semibold leading-[1.1] sm:text-4xl">
            {greeting(now)}.
            <span className="block text-[#85858d] dark:text-[#76767f]">
              {formatDate(now, { weekday: 'long', month: 'long', year: false })}.
            </span>
          </h1>
          {due.length + reminders.length > 0 ? (
            <p className="mt-2 text-[15px] text-neutral-500">
              {[
                due.length ? `${due.length} to check in with` : null,
                reminders.length
                  ? `${reminders.length} reminder${reminders.length === 1 ? '' : 's'}`
                  : null,
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {due.length + soon.length > 0 ? (
            <Link
              href="/plan"
              className={plan?.approvedAt ? quietLink : quietButtonClass}
              title="Spread this week’s check-ins over the days, with a text drafted for each"
            >
              {plan?.approvedAt ? 'This week’s plan' : 'Plan the week'}
            </Link>
          ) : null}
          {due.length + soon.length > 0 ? (
            <Link href="/review" className={review.due ? buttonClass : quietLink}>
              {review.due ? 'Start weekly review' : 'Weekly review'}
              {review.due ? ` (${due.length + soon.length})` : ''}
            </Link>
          ) : null}
        </div>
      </header>

      {onboarding.sample.people > 0 ? <SampleBanner count={onboarding.sample.people} /> : null}
      {showWelcome ? (
        <WelcomeCard empty={total === 0} sampleLoaded={onboarding.sample.loaded} />
      ) : null}

      <div data-tour="quick-capture" className="space-y-2">
        <QuickCapture autoFocus={false} />
        <Link
          href="/debrief"
          className="inline-flex items-center gap-1.5 text-sm text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline dark:hover:text-neutral-100"
        >
          <span aria-hidden>🎙</span> Just saw someone? Talk it through
        </Link>
      </div>

      <UnfinishedDrafts />

      {toDebrief.length ? (
        <Section title="How did it go?">
          <MeetingsToDebrief
            meetings={toDebrief.map((m) => ({
              id: m.id,
              kind: m.kind,
              title: m.title,
              end: m.end,
              names: m.people.map((p) => p.name),
            }))}
          />
        </Section>
      ) : null}

      {suggestions.total > 0 ? (
        <Link
          href="/suggestions"
          className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:bg-neutral-800"
        >
          <span>
            <span className="font-medium">To review: </span>
            {[
              suggestions.job_change
                ? `${suggestions.job_change} job change${suggestions.job_change === 1 ? '' : 's'}`
                : null,
              suggestions.meeting
                ? `${suggestions.meeting} meeting${suggestions.meeting === 1 ? '' : 's'} to log`
                : null,
              suggestions.contact_update
                ? `${suggestions.contact_update} ${suggestions.contact_update === 1 ? 'person' : 'people'} to fill in`
                : null,
              suggestions.contact_new ? `${suggestions.contact_new} new from Contacts` : null,
              suggestions.transcript
                ? `${suggestions.transcript} meeting note${suggestions.transcript === 1 ? '' : 's'} to sort`
                : null,
              suggestions.capture
                ? `${suggestions.capture} note${suggestions.capture === 1 ? '' : 's'} you texted yourself`
                : null,
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
          <span className="text-neutral-500">Review →</span>
        </Link>
      ) : null}

      <IntakeTodayCards db={d} today={today} />
      {unanswered > 0 ? (
        <Link
          href="/email"
          className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:bg-neutral-800"
        >
          <span>
            <span className="font-medium">Email: </span>
            {unanswered} waiting on your reply
          </span>
          <span className="text-neutral-500">See them →</span>
        </Link>
      ) : null}

      {total === 0 && !showWelcome ? (
        <EmptyState
          title="Start with the people who matter"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/import" className={accentButtonClass}>
                Import your contacts
              </Link>
              <Link href="/people/new" className={quietButtonClass}>
                Add your first person
              </Link>
            </div>
          }
        >
          Add the people you want to keep up with. Put them in a circle and this page tells you
          who’s due for a check-in.
        </EmptyState>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-6">
          {evenOut && evenOut.moves.length > 0 ? (
            <EvenOutCard dueToday={due.length} perDay={loop.perDay} lastDay={evenOut.lastDay} />
          ) : null}
          {waiting.length ? (
            <Section
              title="Waiting on you"
              action={
                <Link href="/waiting" className="text-xs text-neutral-500 hover:underline">
                  See all
                </Link>
              }
            >
              <WaitingList
                items={waiting
                  .slice(0, SHOW_WAITING)
                  .map((w) => ({ ...w, at: w.at.toISOString() }))}
              />
            </Section>
          ) : null}
          <div data-tour="due">
            <Section
              title={`Check in with${due.length ? ` · ${due.length}` : ''}`}
              action={
                <span className="flex items-center gap-3">
                  {due.length ? (
                    <Link
                      href="/send"
                      className="font-medium text-accent-700 hover:underline dark:text-accent-400"
                    >
                      Send texts →
                    </Link>
                  ) : null}
                  <Link href="/circles" className="text-xs text-neutral-500 hover:underline">
                    Circles and cadences
                  </Link>
                </span>
              }
            >
              <DueList
                people={showAll ? due : due.slice(0, SHOW_DUE)}
                empty={
                  total === 0 ? (
                    'Nobody yet.'
                  ) : (
                    <Tip
                      tip={
                        <>
                          You’re caught up. People show up here when they’re due, based on their{' '}
                          <Link href="/circles" className="underline">
                            circle
                          </Link>
                          . Someone with no circle never comes due.
                        </>
                      }
                    />
                  )
                }
              />
              {!showAll && due.length > SHOW_DUE ? (
                <Link
                  href="/?due=all"
                  className="mt-2 inline-block text-sm text-neutral-500 hover:underline"
                >
                  Show all {due.length}
                </Link>
              ) : null}
              {soon.length > 0 ? (
                <p className="mt-3 text-xs text-neutral-500">
                  Coming up:{' '}
                  {soon.slice(0, 6).map((p, i) => (
                    <span key={p.id}>
                      {i > 0 ? ', ' : ''}
                      <Link href={`/people/${p.id}`} className="hover:underline">
                        {p.name}
                      </Link>
                    </span>
                  ))}
                  {soon.length > 6 ? ` and ${soon.length - 6} more` : ''}
                </p>
              ) : null}
            </Section>
          </div>

          {loop.findLoops && total > 0 ? (
            <Section
              title={`Open loops${loops.length ? ` · ${loops.length}` : ''}`}
              action={
                <AskClaude
                  reach={claude}
                  prompt={promptText('close_loops')}
                  className="text-xs text-neutral-500 hover:underline"
                >
                  Close these with Claude
                </AskClaude>
              }
            >
              <OpenLoops
                today={today}
                loops={loops.map((l) => ({
                  id: l.id,
                  title: l.title,
                  quote: l.quote,
                  dueOn: l.dueOn,
                  remindOn: defaultLoopDay(l, today),
                  foundBy: l.foundBy,
                  sourceKind: l.sourceKind,
                  person: l.person ? { id: l.person.id, name: l.person.name } : null,
                }))}
                empty={
                  <Tip tip="Promises you write in notes or touch logs, like “I’ll send her the deck Friday”, show up here so they don’t slip. One tap turns one into a reminder." />
                }
              />
            </Section>
          ) : null}

          <Section title={`Reminders${reminders.length ? ` · ${reminders.length}` : ''}`}>
            <ReminderList
              reminders={sp.reminders === 'all' ? reminders : reminders.slice(0, SHOW_REMINDERS)}
              empty={
                <Tip tip="Nothing due today. Typing “follow up in 2 weeks” in the box above makes a reminder too." />
              }
            />
            {sp.reminders !== 'all' && reminders.length > SHOW_REMINDERS ? (
              <Link
                href="/?reminders=all"
                className="mt-2 inline-block text-sm text-neutral-600 hover:underline dark:text-neutral-400"
              >
                Show all {reminders.length}
              </Link>
            ) : null}
            <div className="mt-3">
              <AddReminderForm collapsed />
            </div>
          </Section>
        </div>

        <aside className="space-y-4">
          {trips.length ? (
            <Section title="Trips coming up">
              <ul className="space-y-2 text-sm">
                {trips.map((t) => (
                  <li key={t.id}>
                    <Link
                      href={`/network/places?city=${encodeURIComponent(t.city)}&from=${t.startOn}${t.endOn ? `&to=${t.endOn}` : ''}#travel`}
                      className="font-medium hover:underline"
                    >
                      {t.city}
                    </Link>
                    <span className="text-neutral-500">
                      {' '}
                      · {formatDayRange(t.startOn, t.endOn)}
                    </span>
                    <div className="text-xs text-neutral-500">
                      {t.people
                        ? `${t.people} ${t.people === 1 ? 'person' : 'people'} you know there`
                        : 'Nobody you know there yet'}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          <Section
            title="Birthdays and dates"
            action={
              dates.length ? (
                <Link
                  href="/network/occasions"
                  className="text-neutral-600 hover:underline dark:text-neutral-400"
                >
                  Gift ideas
                </Link>
              ) : null
            }
          >
            {dates.length === 0 ? (
              <Tip tip="Nothing in the next two weeks. Add birthdays and anniversaries under Dates on someone’s page." />
            ) : (
              <ul className="space-y-2 text-sm">
                {dates.map((x) => {
                  const n = ageOn(x.year, x.nextYear);
                  const what =
                    x.kind === 'birthday'
                      ? `birthday${n ? ` (${n})` : ''}`
                      : x.kind === 'anniversary'
                        ? `anniversary${n ? ` (${n} years)` : ''}`
                        : (x.label ?? 'date');
                  return (
                    <li key={x.id}>
                      <Link href={`/people/${x.person.id}`} className="font-medium hover:underline">
                        {x.person.name}
                      </Link>
                      <span className="text-neutral-500">’s {what}</span>
                      <div
                        className={`text-xs ${x.daysAway <= 2 ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-neutral-500'}`}
                      >
                        {formatMonthDay(x.month, x.day)} · {formatDaysAway(x.daysAway)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="This week">
            {recent.length === 0 ? (
              <Tip tip="Touches and notes from the last 7 days show here. Log one with a tap, or with the quick capture box." />
            ) : (
              <ul className="space-y-2.5 text-sm">
                {recent.map((item) => (
                  <li key={item.id}>
                    {item.type === 'touch' ? (
                      <>
                        <span className="text-neutral-500">
                          {TOUCH_VERB[item.kind] ?? 'Touch'}{' '}
                        </span>
                        {item.people.map((p, i) => (
                          <span key={p.id}>
                            {i > 0 ? ', ' : ''}
                            <Link href={`/people/${p.id}`} className="font-medium hover:underline">
                              {p.name}
                            </Link>
                          </span>
                        ))}
                      </>
                    ) : (
                      <>
                        <span className="text-neutral-500">Note on </span>
                        {item.person ? (
                          <Link
                            href={`/people/${item.person.id}`}
                            className="font-medium hover:underline"
                          >
                            {item.person.name}
                          </Link>
                        ) : (
                          'a company'
                        )}
                      </>
                    )}
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                      {' '}
                      · {timeAgo(item.at)}
                    </span>
                    {item.body ? (
                      <p className="line-clamp-2 text-xs text-neutral-500">{plain(item.body)}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </aside>
      </div>
    </div>
  );
}
