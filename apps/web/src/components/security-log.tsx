import { deviceLabel } from '@crm/core';
import { timeAgo } from '@crm/core/shared';
import type { SecurityEventRow } from '@crm/db';
import { confirmSignIn, rejectSignIn } from '@/server/account-actions';
import { securityLabel } from '@/server/model/security-log';
import { Dot, when } from './settings-ui';
import { Section, buttonClass, quietButtonClass } from './ui';

const BAD = new Set(['sign_in_failed', 'recovery_failed', 'key_refused']);
const NOTABLE = new Set([
  'password_recovered',
  'recovery_requested',
  'exported',
  'encryption_off',
  'recovery_key_shown',
]);

/** Browsers are named; scripts and apps show the first word of what they send. */
function sender(e: SecurityEventRow): string | null {
  if (!e.userAgent) return null;
  const label = deviceLabel(e.userAgent);
  return label.startsWith('Unknown') ? e.userAgent.split(/[\s/]/)[0]!.slice(0, 40) : label;
}

const from = (address: string | null) => (address && address !== 'direct' ? address : null);

export function SecurityEvents({ events }: { events: SecurityEventRow[] }) {
  return (
    <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
      {events.map((e) => (
        <li key={e.id} className="flex items-start gap-3 py-2.5 text-sm">
          <span className="mt-1.5">
            <Dot tone={BAD.has(e.kind) ? 'bad' : NOTABLE.has(e.kind) ? 'warn' : 'off'} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="break-words">
              <span className="font-medium">{securityLabel(e.kind)}</span>
              {e.detail ? (
                <span className="text-neutral-600 dark:text-neutral-400">
                  {' '}
                  · {e.kind === 'signed_in' ? `with your ${e.detail}` : e.detail}
                </span>
              ) : null}
              {BAD.has(e.kind) && e.count > 1 ? (
                <span className="text-neutral-600 dark:text-neutral-400"> · {e.count} times</span>
              ) : null}
            </p>
            <p className="text-xs text-neutral-500">
              {[sender(e), from(e.address)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <time
            dateTime={e.lastAt.toISOString()}
            title={when(e.lastAt.toISOString())}
            className="shrink-0 text-xs text-neutral-500"
          >
            {timeAgo(e.lastAt)}
          </time>
        </li>
      ))}
    </ul>
  );
}

/** On Today and Settings → Sign-in: a sign-in from a browser not seen before. */
export function NewDeviceCard({ events }: { events: SecurityEventRow[] }) {
  if (!events.length) return null;
  return (
    <Section title="Was this you?" id="new-device">
      <ul className="space-y-4">
        {events.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 text-sm">
              <span className="font-medium">{sender(e) ?? 'A new device'}</span> signed in with your{' '}
              {e.detail} {timeAgo(e.createdAt)}
              {from(e.address) ? ` from ${from(e.address)}` : ''}.
            </p>
            <div className="flex gap-2">
              <form action={confirmSignIn.bind(null, e.id)}>
                <button className={quietButtonClass}>Yes, it was me</button>
              </form>
              <form action={rejectSignIn.bind(null, e.id)}>
                <button className={buttonClass}>No, sign it out</button>
              </form>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
