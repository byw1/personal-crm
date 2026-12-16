import Link from 'next/link';
import { getSetting } from '@crm/db';
import { timeAgo } from '@crm/core/shared';
import { db } from '@/server/db';
import { requireUser } from '@/server/session';
import { macOnline, outboxCounts, textSettings } from '@/server/model/outbox';
import { planSettings } from '@/server/model/plan';
import { emailProblem } from '@/server/notify/email';
import { lastReplyCheck, replyLog, replySettings } from '@/server/notify/reply';
import { loadNotifySettings, MAC_SEEN_KEY } from '@/server/notify/settings';
import {
  PlanSettingsForm,
  ReplySettingsForm,
  ReplyTry,
  TextSendingForm,
} from '@/components/texts-settings';
import { Section, linkButtonClass } from '@/components/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Texts & plan' };

export default async function TextsSettingsPage() {
  await requireUser();
  const d = db();
  const notify = loadNotifySettings(d);
  const macSeen = getSetting<string>(d, MAC_SEEN_KEY);
  const counts = outboxCounts(d);
  const log = replyLog(d);
  const checked = lastReplyCheck(d);
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h2 className="text-lg font-semibold">Texts & plan</h2>

      <Section
        title="Sending texts"
        action={
          <Link href="/send" className={linkButtonClass}>
            Open Send texts
          </Link>
        }
      >
        <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-400">
          {macOnline(d)
            ? 'The Mac app is running.'
            : macSeen
              ? `The Mac app was last seen ${timeAgo(new Date(macSeen))}.`
              : 'The Mac app hasn’t connected yet.'}
          {counts.queued ? ` ${counts.queued} waiting to send.` : ''}
          {counts.failed ? ` ${counts.failed} didn’t send (see Send texts).` : ''}
        </p>
        <TextSendingForm initial={textSettings(d)} />
      </Section>

      <Section
        title="Sunday plan"
        action={
          <Link href="/plan" className={linkButtonClass}>
            Open the plan
          </Link>
        }
      >
        <PlanSettingsForm initial={planSettings(d)} />
      </Section>

      <Section title="Reply to the digest">
        <ReplySettingsForm
          initial={replySettings(d, notify.email)}
          emailReady={!emailProblem(notify.email) && notify.channels.email}
        />
        {checked ? (
          <p className="mt-3 text-xs text-neutral-500">
            Last checked {timeAgo(new Date(checked))}.
          </p>
        ) : null}
        {log.length ? (
          <div className="mt-5">
            <h3 className="mb-2 text-sm font-medium">Recent replies</h3>
            <ul className="space-y-3 text-sm">
              {log.slice(0, 5).map((e) => (
                <li key={e.at}>
                  <p className="text-xs text-neutral-500">{timeAgo(new Date(e.at))}</p>
                  {e.outcomes.map((o, i) => (
                    <p key={i} className={o.ok ? '' : 'text-neutral-500'}>
                      {o.ok ? '✓' : '–'} {o.message}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Section>

      <Section title="Try a reply">
        <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
          One thing per line or comma: “called Sarah”, “texted Tom and Mia”, “coffee with Ana
          yesterday”, “snooze Tom 2 weeks” (or “till Friday”), “done send the deck”, “note Mia:
          moving to Austin”.
        </p>
        <ReplyTry />
      </Section>
    </div>
  );
}
