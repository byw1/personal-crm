import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { LoginForm } from '@/components/auth-forms';
import { ForgetOfflineCopies } from '@/components/shell/forget-offline';
import { afterSignIn, requestPasskeyContext } from '@/server/passkey-context';
import { currentUser, hasOwner } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const next = afterSignIn((await searchParams).next);
  if (!(await hasOwner())) redirect('/setup');
  if (await currentUser()) redirect(next);
  const ctx = await requestPasskeyContext();
  return (
    <AuthCard title="Sign in">
      <LoginForm passkeys={ctx.supported} next={next} />
      <ForgetOfflineCopies />
    </AuthCard>
  );
}
