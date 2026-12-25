import Link from 'next/link';
import { BRAND } from '@crm/brand';
import { EmptyState, buttonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Not in the demo' };

/** Where the demo server sends the settings that need a real computer or account. */
export default async function NotInDemoPage() {
  await requireUser();
  return (
    <EmptyState
      title="This part isn’t in the demo"
      action={
        <Link href={`https://github.com/${BRAND.repo}#readme`} className={buttonClass}>
          Get {BRAND.name}
        </Link>
      }
    >
      <h1 className="sr-only">Not in the demo</h1>
      It connects to your own computer, phone or accounts, so it only works once you’ve installed
      it.
    </EmptyState>
  );
}
