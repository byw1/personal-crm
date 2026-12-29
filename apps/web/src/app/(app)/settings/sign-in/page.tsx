import Link from 'next/link';
import { deviceLabel, passkeyProvider } from '@crm/core';
import { timeAgo } from '@crm/core/shared';
import { savedCodesStatus } from '@crm/db';
import { ChangePasswordForm, RecoveryCodes } from '@/components/account';
import { AddPasskeyButton } from '@/components/passkeys';
import { NewDeviceCard, SecurityEvents } from '@/components/security-log';
import { Empty, Section, buttonClass, inputClass, linkButtonClass } from '@/components/ui';
import { db } from '@/server/db';
import { listPasskeys } from '@/server/model/passkeys';
import { listSecurity, signInsToReview } from '@/server/model/security-log';
import { REMEMBER_DAYS, listSessions } from '@/server/model/sessions';
import {
  deletePasskeyAction,
  renamePasskeyAction,
  signOutDeviceAction,
  signOutOtherDevicesAction,
} from '@/server/passkey-actions';
import { requestPasskeyContext } from '@/server/passkey-context';
import { currentSessionId, requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign-in and devices' };

export default async function SignInSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ recovered?: string; stranger?: string }>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const ctx = await requestPasskeyContext();
  const keys = listPasskeys(db(), user.id);
  const devices = listSessions(db(), user.id);
  const thisSession = await currentSessionId();
  const codes = savedCodesStatus(db(), user.id);
  const review = signInsToReview(db(), thisSession);
  const { events } = listSecurity(db(), { limit: 6 });
  const here = keys.filter((k) => k.rpId === ctx.rpId);
  const elsewhere = keys.filter((k) => k.rpId !== ctx.rpId);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h2 className="text-lg font-semibold">Sign-in and devices</h2>

      {sp.recovered ? (
        <p
          role="status"
          className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
        >
          Your new password is set and every other device was signed out.
        </p>
      ) : null}
      {sp.stranger ? (
        <p
          role="alert"
          className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        >
          That device is signed out. Change your password now, then check that every passkey, device
          and{' '}
          <Link href="/settings/integrations" className="underline">
            API key
          </Link>{' '}
          listed is yours.
        </p>
      ) : null}
      <NewDeviceCard events={review} />

      <Section title="Password" id="password">
        <ChangePasswordForm hasPasskey={here.length > 0} />
      </Section>

      <Section title="If you forget your password" id="recovery">
        <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-400">
          Keep ten one-time codes somewhere safe, like a password manager or a printout. Any one of
          them sets a new password from the sign-in page. Without a code, you can still reset it on
          the computer the CRM runs on.
        </p>
        <RecoveryCodes
          left={codes.left}
          madeOn={codes.madeAt ? timeAgo(codes.madeAt).toLowerCase() : null}
        />
      </Section>

      <Section title="Passkeys">
        <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-400">
          Sign in with Face ID or Touch ID instead of your password. A passkey works at the address
          it was made on, so make one at each address you use. Your password always works too.
        </p>
        {ctx.supported ? (
          <div className="mb-4">
            <AddPasskeyButton className={buttonClass} />
          </div>
        ) : (
          <p className="mb-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {ctx.reason}
          </p>
        )}
        <PasskeyList title={`At ${ctx.rpId}`} keys={here} />
        {elsewhere.length ? <PasskeyList title="At other addresses" keys={elsewhere} /> : null}
        {!keys.length ? <Empty>No passkeys yet.</Empty> : null}
      </Section>

      <Section
        title="Signed-in devices"
        action={
          devices.length > 1 ? (
            <form action={signOutOtherDevicesAction}>
              <button className={linkButtonClass}>Sign out everywhere else</button>
            </form>
          ) : null
        }
      >
        <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-400">
          A remembered device stays signed in until {REMEMBER_DAYS} days after you last used it.
        </p>
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {deviceLabel(d.userAgent)}
                  {d.id === thisSession ? (
                    <span className="ml-2 rounded bg-neutral-200 px-1.5 py-0.5 text-xs font-normal dark:bg-neutral-800">
                      This device
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-neutral-500">
                  {d.method === 'passkey' ? 'Passkey' : 'Password'} · signed in{' '}
                  {timeAgo(d.createdAt)} · last used {timeAgo(d.lastSeenAt)}
                  {d.remember ? '' : ' · until the browser closes'}
                </p>
              </div>
              <form action={signOutDeviceAction}>
                <input type="hidden" name="id" value={d.id} />
                <button className={linkButtonClass}>Sign out</button>
              </form>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="Security log"
        action={
          <Link href="/settings/sign-in/activity" className={linkButtonClass}>
            See all
          </Link>
        }
      >
        {events.length ? <SecurityEvents events={events} /> : <Empty>Nothing here yet.</Empty>}
      </Section>
    </div>
  );
}

function PasskeyList({ title, keys }: { title: string; keys: ReturnType<typeof listPasskeys> }) {
  if (!keys.length) return null;
  return (
    <div className="mt-2">
      <h3 className="mb-1 text-xs font-medium text-neutral-500">{title}</h3>
      <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
        {keys.map((k) => (
          <li key={k.id} className="py-2.5">
            <div className="flex items-center gap-2">
              <form action={renamePasskeyAction} className="flex min-w-0 flex-1 gap-2">
                <input type="hidden" name="id" value={k.id} />
                <input
                  name="name"
                  defaultValue={k.name}
                  aria-label="Passkey name"
                  maxLength={80}
                  className={`${inputClass} py-1`}
                />
                <button className={linkButtonClass}>Rename</button>
              </form>
              <form action={deletePasskeyAction}>
                <input type="hidden" name="id" value={k.id} />
                <button className={`${linkButtonClass} hover:text-red-600`}>Remove</button>
              </form>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              {[
                k.rpId,
                passkeyProvider(k.aaguid),
                k.backedUp ? 'synced' : null,
                `added ${timeAgo(k.createdAt)}`,
                k.lastUsedAt ? `last used ${timeAgo(k.lastUsedAt)}` : 'not used yet',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
