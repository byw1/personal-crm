import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BRAND } from '@crm/brand';
import { isDemo } from '@crm/db';
import { AuthCard } from '@/components/auth-card';
import { accentButtonClass } from '@/components/ui';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: { absolute: `Try ${BRAND.name}` },
  description: `${BRAND.tagline} Try it with sample people, nothing to install.`,
};

/** The demo's front page. Only the demo server (demo/server.mjs) has one. */
export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (!isDemo()) notFound();
  const sp = await searchParams;
  return (
    <AuthCard
      title={sp.ended ? 'That demo has ended' : `Try ${BRAND.name}`}
      subtitle={
        sp.ended
          ? 'Demos are deleted an hour after you stop using them. Start a new one whenever you like.'
          : 'Your own copy with ten made-up people in it. Change anything you like: nobody else sees it.'
      }
    >
      {sp.busy ? (
        <p role="alert" className="mb-4 text-sm text-amber-700 dark:text-amber-400">
          The demo is busy right now. Try again in a few minutes.
        </p>
      ) : null}
      <form action="/demo/start" method="post">
        <button className={`${accentButtonClass} w-full`}>
          {sp.ended ? 'Start a new demo' : 'Open the demo'}
        </button>
      </form>
      <p className="mt-4 text-sm text-neutral-500">
        No account needed. Please don’t type in real people’s details. To keep your own,{' '}
        <Link
          href={`https://github.com/${BRAND.repo}#readme`}
          className="underline underline-offset-2"
        >
          install it on your own computer
        </Link>
        , free.
      </p>
    </AuthCard>
  );
}
