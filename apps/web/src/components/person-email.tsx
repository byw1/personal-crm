import Link from 'next/link';
import { emailWebUrl, timeAgo } from '@crm/core';
import { db } from '@/server/db';
import { getEmailSettings } from '@/server/email/settings';
import { personEmail, type EmailRow } from '@/server/model/email';
import { pendingJobChange } from '@/server/model/job-radar';
import { markEmailHandledAction } from '@/server/email-actions';
import { acceptSuggestionAction, dismissSuggestionAction } from '@/server/sync-actions';
import { UndoButton } from './shell/toast';
import { Section, buttonClass, quietButtonClass } from './ui';

/**
 * The email card on someone's page (last email, unanswered ones) and the
 * "looks like they changed jobs" banner. Server components; both render
 * nothing when there's nothing to say.
 */

const small = `${quietButtonClass} !px-2.5 !py-1 !text-xs`;

function Line({ e, provider }: { e: EmailRow; provider: string }) {
  return (
    <a
      href={emailWebUrl(provider, e.messageId)}
      target={provider === 'gmail' ? '_blank' : undefined}
      rel="noreferrer"
      className="block min-w-0 hover:underline"
    >
      <span className="block truncate font-medium">{e.subject || '(no subject)'}</span>
      {e.snippet ? (
        <span className="block truncate text-xs text-neutral-500">{e.snippet}</span>
      ) : null}
    </a>
  );
}

export function PersonEmail({ personId, who }: { personId: string; who: string }) {
  const d = db();
  const settings = getEmailSettings(d);
  const data = personEmail(d, personId);
  if (!data.last) return null;
  const provider = settings.provider;
  return (
    <Section
      title="Email"
      action={
        <Link href="/email" className="text-neutral-500 hover:underline">
          All
        </Link>
      }
    >
      <div className="space-y-3 text-sm">
        {data.unanswered.length ? (
          <div>
            <p className="mb-1 text-xs font-medium text-amber-700 dark:text-amber-400">
              Waiting on your reply
            </p>
            <ul className="space-y-2">
              {data.unanswered.map((u) => (
                <li key={u.id} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <Line e={u} provider={provider} />
                    <span className="text-xs text-neutral-500">{timeAgo(u.sentAt)}</span>
                  </div>
                  <UndoButton
                    action={markEmailHandledAction.bind(null, u.id, personId)}
                    className={small}
                  >
                    No reply needed
                  </UndoButton>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div>
          <p className="mb-1 text-xs text-neutral-500">
            {data.last.direction === 'out' ? 'You last wrote' : `${who} last wrote`}{' '}
            {timeAgo(data.last.sentAt)}
            {data.recent > 1 ? ` · ${data.recent} emails in 3 months` : ''}
          </p>
          <Line e={data.last} provider={provider} />
        </div>
      </div>
    </Section>
  );
}

export function JobChangeBanner({ personId, who }: { personId: string; who: string }) {
  const change = pendingJobChange(db(), personId);
  if (!change) return null;
  const p = change.payload;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100"
    >
      <div className="min-w-0">
        <p className="font-medium">
          {p.previousCompany
            ? `${who} may have moved to ${p.company}`
            : `${who} may work at ${p.company}`}
          {p.title ? ` as ${p.title}` : ''}.
        </p>
        <p className="text-xs opacity-80">{p.evidence}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <UndoButton
          action={acceptSuggestionAction.bind(null, change.id, undefined, {})}
          className={`${buttonClass} !px-2.5 !py-1 !text-xs`}
        >
          Update job
        </UndoButton>
        <UndoButton action={dismissSuggestionAction.bind(null, change.id)} className={small}>
          Not now
        </UndoButton>
      </div>
    </div>
  );
}
