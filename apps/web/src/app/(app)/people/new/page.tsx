import Link from 'next/link';
import { NewPersonForm } from '@/components/person-forms';
import { allCircles } from '@/server/people';
import { requireUser } from '@/server/session';

export const metadata = { title: 'New person' };

export default async function NewPersonPage() {
  await requireUser();
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">New person</h1>
      <p className="mb-6 text-sm text-neutral-500">
        Only the first name is needed. Add the rest whenever. Have a business card or badge?{' '}
        <Link href="/scan" className="underline underline-offset-2">
          Scan it
        </Link>
        .
      </p>
      <NewPersonForm circles={allCircles()} />
    </div>
  );
}
