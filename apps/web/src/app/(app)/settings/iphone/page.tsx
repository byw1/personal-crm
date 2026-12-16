import { timeAgo } from '@crm/core/shared';
import { Empty, Section } from '@/components/ui';
import { PairIphone, UnpairButton } from '@/components/iphone-pairing';
import { db } from '@/server/db';
import { listDevices } from '@/server/model/mobile';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'iPhone' };

/** Pair the native iPhone app (apps/ios) and see which phones are signed in. */
export default async function IphoneSettingsPage() {
  await requireUser();
  const devices = listDevices(db());
  const now = new Date();
  return (
    <div className="space-y-6">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        The iPhone app keeps a copy of your people on the phone, so it opens instantly and works
        without a connection. It adds Home and Lock Screen widgets, a Share button for adding people
        from anywhere, and answers Siri: “When did I last talk to Sarah?”
      </p>

      <Section title="Pair a phone">
        <PairIphone />
      </Section>

      <Section title="Signed-in phones">
        {devices.length ? (
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                <div>
                  <div className="font-medium">{d.name}</div>
                  <div className="text-xs text-neutral-500">
                    Paired {timeAgo(new Date(d.createdAt), now)}
                    {d.lastSeenAt
                      ? ` · last used ${timeAgo(new Date(d.lastSeenAt), now)}`
                      : ' · not used yet'}
                  </div>
                </div>
                <UnpairButton id={d.id} name={d.name} />
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No phones yet.</Empty>
        )}
      </Section>
    </div>
  );
}
