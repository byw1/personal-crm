import Link from 'next/link';
import { allCircles } from '@/server/people';
import { ImportFlow } from '@/components/import-flow';
import { LoadSampleButton } from '@/components/onboarding';
import { linkButtonClass } from '@/components/ui';
import { db } from '@/server/db';
import { listFields } from '@/server/model/fields';
import { requireUser } from '@/server/session';
import { ImportTabs } from './import-tabs';

export const metadata = { title: 'Import contacts' };

type Search = Promise<Record<string, string | undefined>>;

export default async function ImportPage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const welcome = (await searchParams).welcome === '1';
  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="text-2xl font-semibold tracking-tight">
        {welcome ? 'Bring in the people you already know' : 'Import contacts'}
      </h1>
      <p className="mb-6 mt-1 text-sm text-neutral-500">
        From Apple Contacts, Google Contacts, LinkedIn, another CRM or any spreadsheet. You’ll see
        everyone before anything is saved, and people you already have are filled in, not copied.
        {welcome ? (
          <>
            {' '}
            <Link href="/" className={linkButtonClass}>
              Skip for now
            </Link>
          </>
        ) : null}
      </p>
      {welcome ? (
        <p className="-mt-3 mb-6 flex flex-wrap items-center gap-2 text-sm text-neutral-500">
          Rather look around first?
          <LoadSampleButton className={linkButtonClass} thenTour>
            Try it with sample people and a quick tour
          </LoadSampleButton>
        </p>
      ) : null}
      {welcome ? null : <ImportTabs active="/import" />}
      <ImportFlow
        circles={allCircles().map((c) => ({ id: c.id, name: c.name }))}
        fields={listFields(db()).map(({ id, name, kind, options }) => ({
          id,
          name,
          kind,
          options,
        }))}
      />
    </div>
  );
}
