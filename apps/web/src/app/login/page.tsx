import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { LoginForm } from '@/components/auth-forms';
import { currentUser, hasOwner } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

export default async function LoginPage() {
  if (!(await hasOwner())) redirect('/setup');
  if (await currentUser()) redirect('/');
  return (
    <AuthCard title="Sign in">
      <LoginForm />
    </AuthCard>
  );
}
