import Link from 'next/link';
import { configuredPublicUrl, timeAgo } from '@crm/core';
import { Section } from '@/components/ui';
import { CopyButton } from '@/components/settings-forms';
import { GoogleConnectForm, GoogleOptionsForm } from '@/components/google-contacts';
import { db } from '@/server/db';
import { canRedirectTo } from '@/server/google/api';
import { googleState } from '@/server/google/settings';
import { requestOrigin } from '@/server/origin';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Google Contacts' };
export const dynamic = 'force-dynamic';

const PROBLEMS: Record<string, string> = {
  denied: 'You said no on Google’s page, so nothing was connected.',
  expired: 'That sign-in took too long or was already used. Try again.',
  scope:
    'Google asks with a tick box whether the CRM may see your contacts. Tick it and try again.',
  client: 'Google didn’t accept the client ID and secret. Check both, then try again.',
  google: 'Something went wrong on Google’s side. Try again.',
};

const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className="font-medium underline">
    {children}
  </a>
);

type Search = Promise<Record<string, string | undefined>>;

export default async function GooglePage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const q = await searchParams;
  const s = googleState(db());
  const origin = await requestOrigin();
  const canConnect = canRedirectTo(origin);
  const callback = `${origin}/api/google/callback`;
  const configured = configuredPublicUrl();
  const better = configured && canRedirectTo(configured) ? configured.replace(/\/+$/, '') : null;
  const problem = q.problem ? (PROBLEMS[q.problem] ?? PROBLEMS.google) : null;
  const on = s.connected && !s.expired;

  return (
    <div className="space-y-6">
      {problem ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {problem}
        </p>
      ) : null}
      {on && q.connected ? (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Connected. Reading your contacts now.
        </p>
      ) : null}

      <Section title="Google Contacts">
        <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          Keeps the CRM up to date with your Google Contacts, every hour. New people and new details
          come in by themselves; nothing is ever changed in Google, and nobody is deleted here
          because you removed them there.
        </p>
        {on ? (
          <p className="mt-3 text-sm">
            {!s.last
              ? 'On. The first read is under way.'
              : s.last.ok
                ? `On. Last read ${timeAgo(new Date(s.last.at))}: ${s.last.seen} contacts, ${s.last.added} added, ${s.last.filled} filled in.`
                : `Last try ${timeAgo(new Date(s.last.at))} failed: ${s.last.error}`}{' '}
            {s.last?.pending ? (
              <Link href="/suggestions" className="underline">
                {s.last.pending} waiting for you
              </Link>
            ) : null}
          </p>
        ) : s.expired ? (
          <p role="alert" className="mt-3 max-w-2xl text-sm text-red-600 dark:text-red-400">
            Google ended the sign-in, so syncing has stopped. Connect again below. If this happens
            every week, the Google app is still in “Testing”: do step 2 again and publish it.
          </p>
        ) : null}
      </Section>

      {on ? (
        <Section title="What comes in">
          <GoogleOptionsForm state={s} />
        </Section>
      ) : (
        <>
          <Section title="On a Mac? There’s a shorter way">
            <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
              Add your Google account in <strong>System Settings → Internet Accounts</strong> with
              Contacts switched on. Then turn on Contacts in the CRM’s Mac app, under{' '}
              <strong>Contacts &amp; Calendar</strong>. Your Google contacts come in with your Apple
              ones, and you can skip the steps below.
            </p>
          </Section>
          <Section title="Connect directly (about 10 minutes, once)">
            <p className="mb-4 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
              This CRM is yours alone, so Google needs to know it as your own app. It’s free, and
              nobody else can use it.
            </p>
            <ol className="max-w-2xl list-decimal space-y-4 pl-5 text-sm">
              <li>
                <Out href="https://console.cloud.google.com/projectcreate">Make a project</Out> in
                Google Cloud (any name), then{' '}
                <Out href="https://console.cloud.google.com/apis/library/people.googleapis.com">
                  turn on the People API
                </Out>{' '}
                for it.
              </li>
              <li>
                <Out href="https://console.cloud.google.com/auth/overview">
                  Set up the sign-in page
                </Out>
                : pick <strong>External</strong>, and use your own email for both contact addresses.
                Then, under <strong>Audience</strong>, press <strong>Publish app</strong>. Left in
                Testing, Google ends the sign-in every 7 days.
              </li>
              <li>
                <Out href="https://console.cloud.google.com/auth/clients/create">Make a client</Out>{' '}
                of the type <strong>Web application</strong>. Under{' '}
                <strong>Authorized redirect URIs</strong>, add exactly this:
                {canConnect ? (
                  <span className="mt-2 flex flex-wrap items-center gap-2">
                    <code className="break-all rounded bg-neutral-100 px-2 py-1 text-xs dark:bg-neutral-800">
                      {callback}
                    </code>
                    <CopyButton text={callback} />
                  </span>
                ) : (
                  <span className="mt-2 block text-amber-700 dark:text-amber-400">
                    Google only accepts https addresses or this computer’s own. Open this page{' '}
                    {better ? (
                      <a href={`${better}/settings/google`} className="underline">
                        at {better}
                      </a>
                    ) : (
                      <>
                        on the computer the CRM runs on, at http://localhost, or turn on Tailscale
                        in{' '}
                        <Link href="/settings" className="underline">
                          Settings → Access
                        </Link>
                      </>
                    )}
                    , then carry on.
                  </span>
                )}
              </li>
              <li>
                Paste what Google gives you here. Google then warns that it hasn’t checked this app.
                That’s expected, since the app is yours: choose <strong>Advanced</strong>, then
                continue, and tick the box for contacts.
                <div className="mt-3">
                  <GoogleConnectForm
                    clientId={s.clientId}
                    hasSecret={s.hasSecret}
                    canConnect={canConnect}
                    again={s.expired}
                  />
                </div>
              </li>
            </ol>
          </Section>
        </>
      )}
    </div>
  );
}
