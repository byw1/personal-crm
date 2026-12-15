import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { PasskeyOffer } from '@/components/passkeys';
import { skipPasskeyOffer } from '@/server/passkey-actions';
import { requestPasskeyContext } from '@/server/passkey-context';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Faster sign-in' };

/** Shown once after a password sign-in, where passkeys work and none exists yet. */
export default async function PasskeySetupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  await requireUser();
  // Only a path on this site, so the link can't send anyone elsewhere.
  const asked = (await searchParams).next ?? '';
  const next = asked.startsWith('/') && !asked.startsWith('//') ? asked : '/';
  const ctx = await requestPasskeyContext();
  if (!ctx.supported) redirect(next);
  return (
    <AuthCard title="Skip the password next time">
      <PasskeyOffer next={next} notNow={skipPasskeyOffer.bind(null, next)} />
    </AuthCard>
  );
}
