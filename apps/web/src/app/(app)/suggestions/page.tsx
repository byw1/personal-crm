import Link from 'next/link';
import { timeAgo } from '@crm/core';
import { db } from '@/server/db';
import { pendingSuggestions, syncStatus, type SyncRun } from '@/server/model/sync';
import {
  BulkButtons,
  SuggestionCard,
  SyncSettingsForm,
  type SuggestionView,
} from '@/components/suggestions';
import { CaptureSuggestion } from '@/components/messages';
import { aiFeatures } from '@/server/ai/runtime';
import { Empty, Section } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Suggestions' };
export const dynamic = 'force-dynamic';

function last(run: SyncRun | null, what: string) {
  if (!run) return `${what}: not synced yet`;
  return `${what}: synced ${timeAgo(new Date(run.at))}, ${run.seen} read`;
}

/**
 * The review queue for what the Mac app reads from Apple Contacts and the
 * calendar, and what comes in from Google Contacts. Nothing changes in the CRM until you say so here.
 */
export default async function SuggestionsPage() {
  await requireUser();
  const d = db();
  const status = syncStatus(d);
  const all: SuggestionView[] = pendingSuggestions(d).filter((s) => s.kind !== 'capture');
  const captures = pendingSuggestions(d, 'capture');
  const groups: { kind: SuggestionView['kind']; title: string; hint: string }[] = [
    {
      kind: 'job_change',
      title: 'Job changes',
      hint: 'Spotted in email signatures, new work addresses and LinkedIn imports. Updating ends their current job and adds the new one.',
    },
    {
      kind: 'meeting',
      title: 'Meetings to log',
      hint: 'Past meetings on your calendar with people here. Tap someone to leave them out.',
    },
    {
      kind: 'transcript',
      title: 'Meeting notes to sort',
      hint: 'Transcripts and notes sent in from Granola, Zoom, Zapier or a Shortcut. Sorting files a summary on each person’s page.',
    },
    {
      kind: 'contact_update',
      title: 'Details from Contacts',
      hint: 'What your address book has that the CRM doesn’t. Filling in only adds; it never replaces.',
    },
    {
      kind: 'contact_new',
      title: 'New from Contacts',
      hint: 'People in Apple or Google Contacts who aren’t here yet.',
    },
  ];
  const neverSynced =
    !status.contacts && !status.google && !status.calendar && all.length === 0 && !captures.length;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Suggestions</h1>
        <p className="text-sm text-neutral-500">
          {status.google && !status.contacts ? null : `${last(status.contacts, 'Contacts')} · `}
          {status.google ? `${last(status.google, 'Google Contacts')} · ` : null}{' '}
          {last(status.calendar, 'Calendar')}
        </p>
      </header>

      {neverSynced ? (
        <Section title="Bring in Contacts and your calendar">
          <p className="text-sm">
            The Mac app can read Apple Contacts and the calendars on your Mac (iCloud, Google,
            Exchange: whatever you’ve added to Calendar) and suggest people to add, details to fill
            in, and meetings to log. Open the app, go to <strong>Contacts &amp; Calendar</strong>,
            and turn them on. Everything stays on your Mac.
          </p>
          <p className="mt-2 text-sm">
            No Mac app? Connect{' '}
            <Link href="/settings/google" className="underline">
              Google Contacts
            </Link>{' '}
            directly.
          </p>
          <p className="mt-2 text-sm">
            To spot job changes and log emails, connect your mailbox in{' '}
            <Link href="/settings/email" className="underline">
              Settings → Email
            </Link>
            .
          </p>
        </Section>
      ) : all.length + captures.length === 0 ? (
        <Empty>You’re all caught up. New suggestions show up here after each sync.</Empty>
      ) : null}

      {captures.length ? (
        <Section id="capture" title={`Texts to your CRM · ${captures.length}`}>
          <p className="text-xs text-neutral-500">
            Notes you sent yourself in Messages. Saving one logs it like the capture box on Today.
          </p>
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {captures.map((c) => (
              <CaptureSuggestion
                key={c.id}
                id={c.id}
                text={c.payload.text ?? ''}
                at={c.occurredAt ? c.occurredAt.toISOString() : null}
                ai={aiFeatures().capture}
              />
            ))}
          </ul>
        </Section>
      ) : null}

      {groups.map((g) => {
        const items = all.filter((s) => s.kind === g.kind);
        if (!items.length) return null;
        return (
          <Section
            key={g.kind}
            id={g.kind}
            title={`${g.title} · ${items.length}`}
            action={<BulkButtons kind={g.kind} count={items.length} />}
          >
            <p className="text-xs text-neutral-500">{g.hint}</p>
            <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {items.map((s) => (
                <SuggestionCard key={s.id} s={s} />
              ))}
            </ul>
          </Section>
        );
      })}

      <Section title="Calendar settings">
        <SyncSettingsForm settings={status.settings} />
      </Section>
    </div>
  );
}
