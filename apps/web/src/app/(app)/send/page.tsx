import Link from 'next/link';
import { todayIn } from '@crm/core';
import { db } from '@/server/db';
import { recentTexts, sendMode, sendQueue, textSettings } from '@/server/model/outbox';
import { claudeReach } from '@/server/claude-reach';
import { SendTexts } from '@/components/send-texts';
import { PageHeader, linkButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Send texts' };

/**
 * Batch send: everyone due (and birthdays, and the week plan's texts for
 * today) as a stack of cards with a drafted text each. `?person=` puts one
 * person first (the Text button on notifications and their page).
 */
export default async function SendPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const d = db();
  const now = new Date();
  const mode = sendMode(d, now);
  const settings = textSettings(d);
  const cards = sendQueue(d, now, todayIn(), { personId: sp.person ?? null });
  return (
    <div className="space-y-4">
      <PageHeader
        title="Send texts"
        subtitle={
          mode === 'mac'
            ? 'Texts go out from Messages on your Mac, after a few seconds to undo.'
            : settings.sendFromMac
              ? 'Your Mac app isn’t answering, so Send opens Messages on this device.'
              : 'Send opens Messages with the text filled in. Turn on sending from your Mac in Settings → Texts.'
        }
        actions={
          <Link href="/settings/texts" className={linkButtonClass}>
            Settings
          </Link>
        }
      />
      <SendTexts cards={cards} mode={mode} claude={claudeReach()} recent={recentTexts(d, now)} />
    </div>
  );
}
