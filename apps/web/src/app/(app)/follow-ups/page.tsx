import Link from 'next/link';
import { shortDay, todayIn } from '@crm/core';
import { db } from '@/server/db';
import { claudeReach } from '@/server/claude-reach';
import { promptText } from '@/lib/claude-prompts';
import { AskClaude } from '@/components/ask-claude';
import { followUpQueue, getEvent } from '@/server/model/intake';
import { FollowUpCard, StopFollowUpsButton } from '@/components/follow-ups';
import {
  EmptyState,
  PageHeader,
  Section,
  linkButtonClass,
  quietButtonClass,
} from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Follow-ups' };

/**
 * Follow-up sequences for new people: every step due now, each with a draft
 * to send yourself, and what's coming next.
 */
export default async function FollowUpsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const d = db();
  const today = todayIn();
  const event = sp.event ? getEvent(d, sp.event) : null;
  const eventId = event?.id ?? null;
  const due = followUpQueue(d, today, { eventId });
  const upcoming = followUpQueue(d, today, { eventId, aheadDays: 90 }).filter((q) => q.lateBy < 0);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title={event ? `Follow-ups: ${event.name}` : 'Follow-ups'}
        subtitle="Drafts for the people you just met. Open one in Messages or Mail, send it, then mark it sent. Nothing goes out on its own."
        actions={
          event ? (
            <Link href="/follow-ups" className={linkButtonClass}>
              All events
            </Link>
          ) : null
        }
      />

      {due.length ? (
        <Section
          title={`Due now (${due.length})`}
          action={
            <AskClaude
              reach={claudeReach()}
              prompt={promptText('draft_follow_ups')}
              className={linkButtonClass}
            >
              Write these with Claude
            </AskClaude>
          }
        >
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {due.map((item) => (
              <FollowUpCard key={item.reminderId} item={item} />
            ))}
          </ul>
        </Section>
      ) : (
        <EmptyState
          title="No follow-ups due"
          action={
            <span className="flex flex-wrap justify-center gap-2">
              <Link href="/events" className={quietButtonClass}>
                Event mode
              </Link>
              <Link href="/scan" className={quietButtonClass}>
                Scan a card
              </Link>
            </span>
          }
        >
          When you add someone with <strong>Plan follow-ups</strong> ticked (scan, event mode or New
          person), a thank-you, a check-in and a coffee invite show up here with drafts ready.
        </EmptyState>
      )}

      {upcoming.length ? (
        <Section title="Coming up">
          <ul className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
            {upcoming.slice(0, 50).map((item) => (
              <li
                key={item.reminderId}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span>
                  <Link
                    href={`/people/${item.person.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {item.person.name}
                  </Link>
                  <span className="text-neutral-500">
                    {' '}
                    · {item.stepLabel} · {shortDay(item.dueOn)}
                  </span>
                </span>
                <StopFollowUpsButton personId={item.person.id} name={item.person.name} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
