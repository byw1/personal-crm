import Link from 'next/link';
import { emailWebUrl, timeAgo } from '@crm/core';
import { db } from '@/server/db';
import { getEmailSettings } from '@/server/email/settings';
import { emailCount, unansweredEmails } from '@/server/model/email';
import { markEmailHandledAction } from '@/server/email-actions';
import { UndoButton } from '@/components/shell/toast';
import { Empty, PersonLink, Section, accentButtonClass, quietButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Email' };
export const dynamic = 'force-dynamic';

const small = `${quietButtonClass} !px-2.5 !py-1 !text-xs`;

/** Emails on the page at once. */
const SHOW = 40;

/** Emails from people here that you haven't answered, newest first. */
export default async function EmailPage() {
  await requireUser();
  const d = db();
  const settings = getEmailSettings(d);
  const total = emailCount(d);
  const waiting = unansweredEmails(d, { days: 30 });
  const shown = waiting.slice(0, SHOW);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Email</h1>
        <p className="text-sm text-neutral-500">
          Emails from people here in the last 30 days that you haven’t answered.{' '}
          <Link href="/settings/email" className="underline">
            Email settings
          </Link>
        </p>
      </header>

      {!settings.enabled && total === 0 ? (
        <Section title="Connect your email">
          <p className="mb-3 text-sm">
            Connect Gmail, iCloud or any IMAP mailbox and every email with someone in the CRM is
            logged for you. You’ll see when you last emailed each person, what’s waiting on your
            reply, and when someone’s signature says they changed jobs.
          </p>
          <Link href="/settings/email" className={accentButtonClass}>
            Connect email
          </Link>
        </Section>
      ) : waiting.length === 0 ? (
        <Empty>Nothing waiting on you. Nice.</Empty>
      ) : (
        <Section title={`Waiting on your reply · ${waiting.length}`}>
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {shown.map((u) => (
              <li key={u.id} data-nav-item className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0 text-sm">
                  <p>
                    <PersonLink id={u.personId} name={u.personName} />{' '}
                    <span className="text-xs text-neutral-500">
                      {timeAgo(u.sentAt)}
                      {u.count > 1 ? ` · ${u.count} in the thread` : ''}
                    </span>
                  </p>
                  <a
                    href={emailWebUrl(settings.provider, u.messageId)}
                    target={settings.provider === 'gmail' ? '_blank' : undefined}
                    rel="noreferrer"
                    className="block truncate font-medium hover:underline"
                  >
                    {u.subject || '(no subject)'}
                  </a>
                  {u.snippet ? (
                    <p className="truncate text-xs text-neutral-500">{u.snippet}</p>
                  ) : null}
                </div>
                <UndoButton
                  action={markEmailHandledAction.bind(null, u.id, u.personId)}
                  className={small}
                >
                  No reply needed
                </UndoButton>
              </li>
            ))}
          </ul>
          {waiting.length > SHOW ? (
            <p className="mt-3 text-xs text-neutral-500">
              Showing the newest {SHOW} of {waiting.length}. The next ones come up as you clear
              these.
            </p>
          ) : null}
        </Section>
      )}
    </div>
  );
}
