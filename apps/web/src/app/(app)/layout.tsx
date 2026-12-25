import { isDemo } from '@crm/db';
import { AppShell } from '@/components/app-shell';
import { DemoBar } from '@/components/demo-bar';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return (
    <>
      {isDemo() ? <DemoBar /> : null}
      <AppShell>{children}</AppShell>
    </>
  );
}
