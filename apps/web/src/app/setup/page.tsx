import { redirect } from 'next/navigation';
import { BRAND } from '@crm/brand';
import { AuthCard } from '@/components/auth-card';
import { SetupForm } from '@/components/auth-forms';
import { hasOwner } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Set up' };

export default async function SetupPage() {
  if (await hasOwner()) redirect('/login');
  return (
    <AuthCard
      title={`Welcome to ${BRAND.name}`}
      subtitle="Create the account you'll sign in with. Everything else is set up inside the app."
    >
      <SetupForm />
    </AuthCard>
  );
}
