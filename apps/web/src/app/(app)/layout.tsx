import { currentRegion } from '@crm/core/shared';
import { AppShell } from '@/components/app-shell';
import { RegionProvider } from '@/components/region';
import { db } from '@/server/db';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  db(); // reads the saved region
  return (
    <RegionProvider region={currentRegion()}>
      <AppShell>{children}</AppShell>
    </RegionProvider>
  );
}
