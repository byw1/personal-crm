import { getDb } from '@crm/db';
import { AuthCard } from '@/components/auth-card';
import { ActButton } from '@/components/act-button';
import { describeAction } from '@/server/notify/act';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Confirm', robots: { index: false } };

/**
 * Where a Done or Snooze link in the digest email lands. Nothing happens on
 * opening it (mail apps and link scanners open links on their own); the
 * button does it. No sign-in needed: the signed link is the permission.
 */
export default async function ActPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const what = describeAction(getDb(), decodeURIComponent(token));
  if (!what) {
    return (
      <AuthCard
        title="This link has expired"
        subtitle="Buttons in the digest work for 7 days. Open the app instead."
      >
        <a href="/" className="text-sm underline">
          Open the CRM
        </a>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={`${what}?`}>
      <ActButton
        token={decodeURIComponent(token)}
        label={what.split(' ')[0] === 'Snooze' ? 'Snooze' : 'Yes, do it'}
      />
    </AuthCard>
  );
}
