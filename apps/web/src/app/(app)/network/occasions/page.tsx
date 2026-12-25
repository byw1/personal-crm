import Link from 'next/link';
import { addDays, formatDaysAway, formatMonthDay, todayIn } from '@crm/core/shared';
import { db } from '@/server/db';
import { countDates, occasions, type Occasion } from '@/server/model/network';
import { DraftDisclosure } from '@/components/network/draft-box';
import { GiftReminderButton } from '@/components/network/gift-reminder';
import { phonesFor } from '@/server/model/network';
import {
  EmptyState,
  PageHeader,
  PersonLink,
  Section,
  Tip,
  chipClass,
  quietButtonClass,
} from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Gifts & dates' };

const WINDOWS = [14, 45, 90];
/** Cards on the page; a big CRM has hundreds of birthdays in 90 days. */
const SHOW = 15;

function what(o: Occasion): string {
  if (o.kind === 'birthday') return `birthday${o.age ? ` (${o.age})` : ''}`;
  if (o.kind === 'anniversary') return `anniversary${o.age ? ` (${o.age} years)` : ''}`;
  return o.label ?? 'date';
}

function greeting(o: Occasion): string {
  const first = o.person.firstName;
  if (o.kind === 'birthday')
    return `Happy birthday, ${first}! Hope you have a great day${o.age && o.age % 10 === 0 ? ' and a brilliant start to the new decade' : ''}. Let's celebrate soon.`;
  if (o.kind === 'anniversary')
    return `Happy anniversary, ${first}! Hope you two have a lovely day.`;
  return `Thinking of you today, ${first}! Hope it's a good one.`;
}

const fmtAt = (d: Date | null) =>
  d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;

/** Birthdays and anniversaries coming up, with gift ideas from your own notes. */
export default async function OccasionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const days = WINDOWS.includes(Number(sp.days)) ? Number(sp.days) : 45;
  const d = db();
  const today = todayIn();
  const from = (Math.max(1, Math.floor(Number(sp.page)) || 1) - 1) * SHOW;
  const all = occasions(d, today, days, { from, count: SHOW });
  const list = all.slice(from, from + SHOW);
  const pageHref = (start: number) =>
    `/network/occasions?days=${days}${start ? `&page=${start / SHOW + 1}` : ''}`;
  const phones = phonesFor(d, [
    ...new Set(list.filter((o) => o.daysAway <= 2).map((o) => o.person.id)),
  ]);
  const any = list.length > 0 || countDates(d) > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gifts & dates"
        subtitle="Birthdays and anniversaries coming up, with ideas pulled from what you've written about each person."
        actions={
          <div className="flex gap-1.5" role="group" aria-label="How far ahead">
            {WINDOWS.map((w) => (
              <Link
                key={w}
                href={`/network/occasions?days=${w}`}
                className={chipClass(w === days)}
                aria-current={w === days ? 'true' : undefined}
              >
                {w} days
              </Link>
            ))}
          </div>
        }
      />

      {!any ? (
        <EmptyState title="No dates yet">
          Add birthdays and anniversaries under Dates on someone&apos;s page, or import contacts
          with birthdays. Gift ideas come from your notes, so write down what people love.
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState title={`Nothing in the next ${days} days`}>
          <Link href="/network/occasions?days=90" className="underline">
            Look 90 days ahead
          </Link>
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {list.map((o) => {
            const dateOn = addDays(today, o.daysAway);
            const ideas = o.ideas.filter((i) => !i.caution);
            const cautions = o.ideas.filter((i) => i.caution);
            return (
              <Section
                key={o.id}
                title={`${formatMonthDay(o.month, o.day)} · ${formatDaysAway(o.daysAway)}`}
              >
                <div className="space-y-3 text-sm">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span>
                      <PersonLink id={o.person.id} name={o.person.name} />
                      <span className="text-neutral-500">’s {what(o)}</span>
                    </span>
                    {o.milestone ? (
                      <span className="rounded-full bg-accent-50 px-2 py-0.5 text-xs font-medium text-accent-800 dark:bg-accent-950/50 dark:text-accent-300">
                        {o.milestone}
                      </span>
                    ) : null}
                  </div>

                  {ideas.length ? (
                    <ul className="space-y-2.5">
                      {ideas.map((i) => (
                        <li key={`${i.topic}-${i.quote}`}>
                          <div className="font-medium">{i.topic}</div>
                          <ul className="ml-4 list-disc text-neutral-700 dark:text-neutral-300">
                            {i.ideas.map((x) => (
                              <li key={x}>{x}</li>
                            ))}
                          </ul>
                          <blockquote className="mt-1 border-l-2 border-neutral-200 pl-2 text-xs text-neutral-500 dark:border-neutral-700">
                            “{i.quote}”
                            <span className="whitespace-nowrap">
                              {' '}
                              (your {i.kind}
                              {fmtAt(i.at) ? `, ${fmtAt(i.at)}` : ''})
                            </span>
                          </blockquote>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Tip
                      tip={`No hints in your notes about ${o.person.firstName} yet. Jot down what they love (“into climbing”, “loves natural wine”) and ideas show up here.`}
                    />
                  )}
                  {cautions.length ? (
                    <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                      Keep in mind: {cautions.map((c) => `“${c.quote}”`).join(' ')}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    {o.kind !== 'other' ? (
                      <GiftReminderButton
                        personId={o.person.id}
                        dateOn={dateOn}
                        title={`Get a gift for ${o.person.firstName}’s ${o.kind}${ideas[0] ? ` (idea: ${ideas[0].ideas[0]!.toLowerCase()})` : ''}`}
                      />
                    ) : null}
                  </div>
                  {o.daysAway <= 2 ? (
                    <DraftDisclosure
                      summary="Draft a message"
                      label={`Message to ${o.person.name}`}
                      phone={phones.get(o.person.id)}
                      rows={3}
                      text={greeting(o)}
                    />
                  ) : null}
                </div>
              </Section>
            );
          })}
          {all.length > SHOW ? (
            <nav aria-label="Pages" className="flex flex-wrap items-center gap-3 text-sm">
              {from > 0 ? (
                <Link href={pageHref(from - SHOW)} rel="prev" className={quietButtonClass}>
                  ← Sooner
                </Link>
              ) : null}
              <span className="text-neutral-500">
                {from + 1}–{from + list.length} of {all.length}, nearest first
              </span>
              {from + SHOW < all.length ? (
                <Link href={pageHref(from + SHOW)} rel="next" className={quietButtonClass}>
                  Later →
                </Link>
              ) : null}
            </nav>
          ) : null}
        </div>
      )}
    </div>
  );
}
