import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { RecoverForm } from '@/components/account';
import { canEmailCode } from '@/server/account-actions';
import { hasOwner } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Set a new password' };

/** For a forgotten password: open to anyone, but useless without a code. */
export default async function RecoverPage() {
  if (!(await hasOwner())) redirect('/setup');
  return (
    <AuthCard title="Set a new password" subtitle="Enter a recovery code and pick a new password.">
      <RecoverForm canEmail={await canEmailCode()} />
      <details className="mt-6 text-sm text-neutral-600 dark:text-neutral-400">
        <summary className="cursor-pointer font-medium">I don’t have a code</summary>
        <div className="mt-2 space-y-2">
          <p>You can always make one on the computer the CRM runs on:</p>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <b>Mac app:</b> with one of its windows open, choose Reset Password… in the menu next
              to the Apple logo.
            </li>
            <li>
              <b>Docker:</b> run{' '}
              <code className="break-words font-mono text-xs">
                docker compose exec app node packages/db/dist/reset-password.js
              </code>
            </li>
          </ul>
          <p>If this browser or phone has a passkey, you can sign in with that instead.</p>
        </div>
      </details>
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="text-neutral-500 hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthCard>
  );
}
