import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BRAND } from '@crm/brand';
import { AuthCard } from '@/components/auth-card';
import { ConnectAnswer } from '@/components/connect-answer';
import { quietButtonClass } from '@/components/ui';
import { db } from '@/server/db';
import { currentUser, requireUser } from '@/server/session';
import { OAuthError, readAuthorize, type ConnectRequest } from '@/server/platform/oauth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connect an app' };

const KEYS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
];

/** "Claude wants to connect": the yes/no screen for one-click connect (docs/claude.md). */
export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params: Record<string, string> = {};
  for (const k of KEYS) if (typeof sp[k] === 'string') params[k] = sp[k];
  if (!(await currentUser())) {
    redirect(
      `/login?next=${encodeURIComponent(`/connect/authorize?${new URLSearchParams(params)}`)}`,
    );
  }
  await requireUser();

  let ask: ConnectRequest;
  try {
    ask = readAuthorize(db(), params);
  } catch (err) {
    if (!(err instanceof OAuthError)) throw err;
    return (
      <AuthCard title="Can’t connect this">
        <p role="alert" className="text-sm text-neutral-600 dark:text-neutral-300">
          {err.message}
        </p>
        <Link href="/settings/claude" className={`${quietButtonClass} mt-5 inline-flex`}>
          Settings → Claude
        </Link>
      </AuthCard>
    );
  }
  const web = ask.kind === 'web';
  return (
    <AuthCard title={web ? 'Connect Claude?' : `Connect ${ask.clientName}?`}>
      <div className="space-y-3 text-sm text-neutral-600 dark:text-neutral-300">
        <p>
          It will be able to read the people, notes and history in your {BRAND.name}. What it reads
          goes to {web ? 'Claude' : 'that app'}.
        </p>
        <p>
          The answer goes to{' '}
          <span className="break-all font-mono text-neutral-900 dark:text-neutral-100">
            {ask.goesTo}
          </span>
          {web ? '.' : ', which is an app on this computer.'}
        </p>
        <p className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {web
            ? 'Only allow this if you just started connecting from your own Claude account.'
            : 'Only allow this if you just started it yourself. Any app on this computer can ask, and the name above is only what it calls itself.'}
        </p>
      </div>
      <ConnectAnswer params={params} />
    </AuthCard>
  );
}
