import Link from 'next/link';
import { headers } from 'next/headers';
import { configuredPublicUrl } from '@crm/core';
import { db } from '@/server/db';
import { hasCaptureKey } from '@/server/capture';
import { duplicateCount } from '@/server/model/duplicates';
import { CaptureSetup } from '@/components/capture-setup';
import { Section, buttonClass, quietButtonClass } from '@/components/ui';

export const metadata = { title: 'Import and export' };

/** The site's own address, for the bookmarklet and the Shortcut. */
async function siteUrl(): Promise<string> {
  const configured = configuredPublicUrl();
  if (configured) return configured.replace(/\/+$/, '');
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3100';
  const proto =
    h.get('x-forwarded-proto')?.split(',')[0] ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export default async function DataPage() {
  const origin = await siteUrl();
  const dupes = duplicateCount(db());
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import and export</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Bring people in, keep the list clean, take everything out whenever you like.
        </p>
      </div>

      <Section title="Import">
        <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
          Apple Contacts (.vcf), Google Contacts (.csv), LinkedIn connections (.csv) or any
          spreadsheet with name and email columns. You review everyone before it’s saved.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/import" className={buttonClass}>
            Import contacts
          </Link>
          <Link href="/people/duplicates" className={quietButtonClass}>
            {dupes
              ? `Review ${dupes} possible duplicate${dupes === 1 ? '' : 's'}`
              : 'Find duplicates'}
          </Link>
        </div>
      </Section>

      <Section title="Export">
        <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
          Your data is yours. JSON has everything (notes, touches, reminders, the lot); CSV opens in
          Numbers or Excel; vCard goes straight into Apple or Google Contacts. To export only some
          people, tick them on the people list.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/export?format=json" className={buttonClass} download>
            Everything (JSON)
          </a>
          <a href="/api/export?format=csv" className={quietButtonClass} download>
            People (CSV)
          </a>
          <a href="/api/export?format=vcard" className={quietButtonClass} download>
            Contacts (vCard)
          </a>
        </div>
      </Section>

      <Section title="Capture from anywhere">
        <CaptureSetup origin={origin} hasKey={hasCaptureKey()} />
      </Section>
    </div>
  );
}
