import Link from 'next/link';
import { headers } from 'next/headers';
import { configuredPublicUrl } from '@crm/core';
import { db } from '@/server/db';
import { hasCaptureKey } from '@/server/capture';
import { duplicateCount } from '@/server/model/duplicates';
import { CaptureSetup } from '@/components/capture-setup';
import { LoadSampleButton, RemoveSampleButton } from '@/components/onboarding';
import { sampleStatus } from '@/server/model/sample';
import { formatBytes } from '@crm/core/shared';
import { fileTotals } from '@/server/model/files';
import { Section, buttonClass, quietButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

/** Past this, backups (14 copies by default) start to need real room. */
const FILES_WARN_BYTES = 1024 ** 3;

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
  await requireUser();
  const origin = await siteUrl();
  const dupes = duplicateCount(db());
  const sample = sampleStatus(db());
  const stored = fileTotals(db());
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
          Apple Contacts, Google Contacts, LinkedIn, another CRM or any spreadsheet (.csv or .xlsx):
          you match up the columns and review everyone before it’s saved. WhatsApp chats become past
          conversations, and Google Contacts can stay in sync by itself.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/import" className={buttonClass}>
            Import contacts
          </Link>
          <Link href="/import/whatsapp" className={quietButtonClass}>
            WhatsApp chats
          </Link>
          <Link href="/settings/google" className={quietButtonClass}>
            Sync Google Contacts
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
          {stored.count > 0 ? (
            <a href="/api/export?format=zip" className={quietButtonClass} download>
              Everything with files (ZIP, {formatBytes(stored.bytes)})
            </a>
          ) : null}
          <a href="/api/export?format=csv" className={quietButtonClass} download>
            People (CSV)
          </a>
          <a href="/api/export?format=vcard" className={quietButtonClass} download>
            Contacts (vCard)
          </a>
        </div>
        {stored.bytes >= FILES_WARN_BYTES ? (
          <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
            Your files take up {formatBytes(stored.bytes)}. Every backup has its own copy of them,
            so check there’s room where your backups go, or keep fewer backups in{' '}
            <Link href="/settings/backups" className="underline">
              Settings → Backups
            </Link>
            .
          </p>
        ) : null}
      </Section>

      <Section id="sample" title="Sample people">
        <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
          {sample.loaded
            ? `${sample.people} made-up ${sample.people === 1 ? 'person is' : 'people are'} in here, with jobs, notes, touches and reminders. Removing them deletes them for good, along with anything you added to them, and leaves everyone else alone.`
            : 'Ten made-up people with jobs, notes, touches, birthdays and reminders, to see how the app works before adding your own. They sit next to anyone you already have, and come out again in one go.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {sample.loaded ? (
            <RemoveSampleButton />
          ) : (
            <LoadSampleButton>Load sample people</LoadSampleButton>
          )}
        </div>
      </Section>

      <Section id="capture" title="Capture from anywhere">
        <CaptureSetup origin={origin} hasKey={hasCaptureKey()} />
      </Section>
    </div>
  );
}
