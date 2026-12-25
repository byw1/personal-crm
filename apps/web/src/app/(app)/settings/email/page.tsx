import Link from 'next/link';
import { timeAgo } from '@crm/core';
import { Section } from '@/components/ui';
import { EmailSettingsForm, SyncEmailButton } from '@/components/email';
import { db } from '@/server/db';
import { EMAIL_PROVIDERS, getEmailSettings, getEmailState } from '@/server/email/settings';
import { emailCount } from '@/server/model/email';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Email' };
export const dynamic = 'force-dynamic';

export default async function EmailSettingsPage() {
  await requireUser();
  const d = db();
  const s = getEmailSettings(d);
  const state = getEmailState(d);
  const last = state.last;
  const stored = emailCount(d);
  return (
    <div className="space-y-6">
      <Section title="Email">
        <p className="mb-4 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          Connect your mailbox and every email with someone in the CRM is logged for you: their page
          shows when you last emailed and anything you haven’t answered, and job changes in
          signatures turn into suggestions. It reads your mail directly from this Mac, read-only,
          and keeps only the subject and a short snippet of emails with people here. Everything else
          is skipped.
        </p>
        <EmailSettingsForm
          initial={s}
          providers={EMAIL_PROVIDERS.map((p) => ({
            id: p.id,
            label: p.label,
            host: p.host,
            passwordUrl: p.passwordUrl,
            passwordHelp: p.passwordHelp,
          }))}
        />
      </Section>

      {s.enabled || last ? (
        <Section title="Sync">
          <div className="space-y-3 text-sm">
            <p>
              {last
                ? last.ok
                  ? `Last read ${timeAgo(new Date(last.at))}: ${last.seen} checked, ${last.stored} with people here, ${last.logged} logged as touches.`
                  : `Last try ${timeAgo(new Date(last.at))} failed: ${last.error}`
                : 'Not read yet.'}{' '}
              {stored ? (
                <>
                  {stored} email{stored === 1 ? '' : 's'} logged in all.{' '}
                  <Link href="/email" className="underline">
                    See what’s waiting on you
                  </Link>
                  .
                </>
              ) : null}
            </p>
            {s.enabled ? (
              <>
                <p className="text-neutral-500">New email is read every 15 minutes.</p>
                <SyncEmailButton />
              </>
            ) : null}
          </div>
        </Section>
      ) : null}
    </div>
  );
}
