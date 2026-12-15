import Link from 'next/link';
import { guessContactKind, parsePastedContact } from '@crm/core';
import { NewPersonForm } from '@/components/person-forms';
import { allCircles, personOptions } from '@/server/people';
import { personWithLink } from '@/server/capture';
import { buttonClass } from '@/components/ui';

export const metadata = { title: 'Add to CRM' };

type Search = Promise<Record<string, string | undefined>>;

/**
 * Where the bookmarklet and the "open in Safari" Shortcut land: the page's
 * title, address and any selected text, read into a new-person form. If the
 * page is the profile of someone you already have, it says so instead.
 */
export default async function CapturePage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const title = (sp.title ?? '').slice(0, 300);
  const url = (sp.url ?? '').slice(0, 2000);
  const text = (sp.text ?? '').slice(0, 4000);
  const isProfile = !!url && guessContactKind(url) === 'social';
  const existing = isProfile ? personWithLink(url) : null;

  if (existing) {
    return (
      <div className="mx-auto max-w-lg">
        <h1 className="text-2xl font-semibold tracking-tight">You already have {existing.name}</h1>
        <p className="mt-1 text-sm text-neutral-500">This profile is on their page.</p>
        <Link href={`/people/${existing.id}`} className={`${buttonClass} mt-4`}>
          Open {existing.name}
        </Link>
      </div>
    );
  }

  // Selected text is the best source; the page title helps on LinkedIn.
  const fromText = parsePastedContact(text);
  const fromTitle = parsePastedContact(/linkedin/i.test(title) ? title : '');
  const got = {
    firstName: fromText.firstName || fromTitle.firstName,
    lastName: (fromText.firstName ? fromText.lastName : fromTitle.lastName) ?? '',
    company: fromText.company ?? fromTitle.company ?? '',
    title: fromText.title ?? fromTitle.title ?? '',
    email: fromText.email ?? '',
    phone: fromText.phone ?? '',
    city: fromText.city ?? '',
    link: fromText.link ?? (isProfile ? url : ''),
    note: !isProfile && url ? `From ${title ? `“${title}” ` : ''}${url}` : '',
  };

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Add to CRM</h1>
      <p className="mb-6 text-sm text-neutral-500">
        {got.firstName
          ? 'Filled in from the page. Check it, then save.'
          : 'Couldn’t find a name on that page. Select a signature or profile text before clicking the bookmarklet, or type it in.'}
      </p>
      <NewPersonForm
        circles={allCircles()}
        people={personOptions()}
        initial={got}
        source="capture"
      />
    </div>
  );
}
