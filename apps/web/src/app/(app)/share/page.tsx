import { ShareInbox } from '@/components/share-inbox';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Shared to the CRM' };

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
  return (
    <div className="mx-auto max-w-lg">
      <ShareInbox problem={problem === 'big' || problem === 'read' ? problem : undefined} />
    </div>
  );
}
