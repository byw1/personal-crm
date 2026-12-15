import { desc, pushSubscriptions, getSetting } from '@crm/db';
import { timeAgo } from '@crm/core/shared';
import {
  EmailForm,
  ScheduleForm,
  SendDigestNowButton,
  SendTestButton,
  SendTestEmailButton,
  ThisDevicePush,
} from '@/components/notification-settings';
import { Empty, Section, linkButtonClass } from '@/components/ui';
import { db } from '@/server/db';
import { removePushDeviceAction } from '@/server/notify/actions';
import { emailProblem } from '@/server/notify/email';
import { loadNotifySettings, MAC_SEEN_KEY } from '@/server/notify/settings';
import { vapidKeys } from '@/server/notify/vapid';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Notifications' };

function timeZones(current: string): string[] {
  const all =
    (Intl as typeof Intl & { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.(
      'timeZone',
    ) ?? [];
  return all.includes(current) ? all : [current, ...all];
}

export default async function NotificationSettingsPage() {
  await requireUser();
  const d = db();
  const s = loadNotifySettings(d);
  const devices = d
    .select()
    .from(pushSubscriptions)
    .orderBy(desc(pushSubscriptions.createdAt))
    .all();
  const macSeen = getSetting<string>(d, MAC_SEEN_KEY);
  const { publicKey } = vapidKeys(d);
  const emailReady = !emailProblem(s.email);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h2 className="text-lg font-semibold">Notifications</h2>

      <Section title="When">
        <ScheduleForm settings={s} zones={timeZones(s.timeZone)} />
      </Section>

      <Section title="Phones and browsers">
        <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-400">
          Turn notifications on from each device you want them on: your iPhone (from the app on your
          Home Screen), and Safari or Chrome on a Mac.
        </p>
        <ThisDevicePush publicKey={publicKey} />
        <div className="mt-5">
          {devices.length ? (
            <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
              {devices.map((dev) => (
                <li key={dev.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <div className="font-medium">{dev.label}</div>
                    <div className="text-xs text-neutral-500">
                      Added {timeAgo(dev.createdAt)}
                      {dev.lastSentAt ? ` · last sent ${timeAgo(dev.lastSentAt)}` : ''}
                      {dev.lastError ? (
                        <span className="text-red-600 dark:text-red-400"> · {dev.lastError}</span>
                      ) : null}
                    </div>
                  </div>
                  <form action={removePushDeviceAction}>
                    <input type="hidden" name="id" value={dev.id} />
                    <button type="submit" className={linkButtonClass}>
                      Remove
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No devices yet.</Empty>
          )}
        </div>
      </Section>

      <Section title="Mac app">
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          The menu bar app shows the same notifications as macOS notifications, and opens the right
          page when you click one. The first time, macOS asks whether to allow them.
        </p>
        <p className="mt-2 text-sm">
          {macSeen
            ? `The Mac app last checked ${timeAgo(new Date(macSeen))}.`
            : 'The Mac app hasn’t checked in yet. It does once it’s running this version.'}
        </p>
      </Section>

      <Section title="Email digest">
        <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-400">
          Optional: get the morning digest by email too, through any SMTP account. The password is
          stored encrypted.
        </p>
        <EmailForm email={s.email} hasPassword={!!s.email.passwordEnc} />
        {emailReady ? (
          <div className="mt-4">
            <SendTestEmailButton />
          </div>
        ) : null}
      </Section>

      <Section title="Try it">
        <div className="flex flex-wrap gap-3">
          <SendTestButton />
          <SendDigestNowButton />
        </div>
      </Section>
    </div>
  );
}
