import Link from 'next/link';
import type { ReactNode } from 'react';
import { ShareInbox } from '@/components/share-inbox';
import { PageHeader } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Shared to the CRM' };

/** What public/sw.js says went wrong, when it couldn't keep what was shared. */
const PROBLEMS: Record<string, ReactNode> = {
  // Next loads Today's scripts for the menu's links on a page that has no
  // <Link> of its own, so this one also saves 20 KB.
  big: (
    <>
      That was too much to share at once. Export the contacts to a file and use{' '}
      <Link href="/import" className="underline underline-offset-2">
        Import
      </Link>{' '}
      instead.
    </>
  ),
  read: 'That didn’t come through. Go back and share it again.',
};

/**
 * What you shared from another Android app. The contents are on the phone
 * (the service worker kept them), so the server only sends the empty screen.
 */
export default async function SharePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const { problem } = await searchParams;
  const wrong = problem === 'big' || problem === 'read' ? PROBLEMS[problem] : null;
  return (
    <div className="mx-auto max-w-lg">
      {wrong ? (
        <>
          <PageHeader title="Shared to the CRM" />
          <p role="alert" className="text-sm">
            {wrong}
          </p>
        </>
      ) : (
        <ShareInbox />
      )}
    </div>
  );
}
