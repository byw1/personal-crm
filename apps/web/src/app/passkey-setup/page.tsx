import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { PasskeyOffer } from '@/components/passkeys';
import { skipPasskeyOffer } from '@/server/passkey-actions';
import { requestPasskeyContext } from '@/server/passkey-context';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Faster sign-in' };

/** Shown once after a password sign-in, where passkeys work and none exists yet. */
export default async function PasskeySetupPage() {
  await requireUser();
  const ctx = await requestPasskeyContext();
  if (!ctx.supported) redirect('/');
  const next = '/';
  return (
    <AuthCard title="Skip the password next time">
      <PasskeyOffer next={next} notNow={skipPasskeyOffer.bind(null, next)} />
    </AuthCard>
  );
}
