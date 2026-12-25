import Link from 'next/link';
import { db } from '@/server/db';
import { commsStatus, waitingOnYou, WAITING_DAYS } from '@/server/model/messages';
import { WaitingList } from '@/components/messages';
import { Section, Tip } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Waiting on you' };
export const dynamic = 'force-dynamic';

const SHOW = 200;

/**
 * People who texted or called and haven't heard back: their last message or
 * call came after anything you sent them. Read from Messages and the call
 * history by the Mac app.
 */
export default async function WaitingPage() {
  await requireUser();
  const d = db();
  const items = waitingOnYou(d, new Date(), { limit: SHOW });
  const status = commsStatus(d);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Waiting on you</h1>
        <p className="mt-1 text-sm text-neutral-500">
          People here who texted or called in the last {WAITING_DAYS} days and haven’t heard back.
          Replying, calling them, or logging a touch takes them off. “Done” does too.
        </p>
      </header>
      {!status.last ? (
        <Section title="Turn on Messages and calls">
          <p className="text-sm">
            The Mac app can read Messages and your call history on the Mac (with your permission) to
            fill this in, and to log your texts and calls as touches. Open the app, go to{' '}
            <strong>Messages &amp; Calls</strong>, and follow the two steps. Everything stays on
            your Mac.
          </p>
        </Section>
      ) : items.length === 0 ? (
        <Tip tip="Nobody’s waiting on you. Nice." />
      ) : (
        <Section title={`${items.length}${items.length === SHOW ? '+' : ''} waiting`}>
          <WaitingList items={items.map((w) => ({ ...w, at: w.at.toISOString() }))} />
        </Section>
      )}
      <p className="text-xs text-neutral-500">
        Only people in your CRM show up, matched by phone or email.{' '}
        <Link href="/suggestions" className="underline">
          Suggestions
        </Link>{' '}
        has people from Contacts you haven’t added.
      </p>
    </div>
  );
}
