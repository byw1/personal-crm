import { currentRegion } from '@crm/core/shared';
import { AppShell } from '@/components/app-shell';
import { RegionProvider } from '@/components/region';
import { db } from '@/server/db';
import { menuSetting } from '@/server/model/menu';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  const menu = menuSetting(db()); // opening the database also reads the saved region
  return (
    <RegionProvider region={currentRegion()}>
      <AppShell menu={menu}>{children}</AppShell>
    </RegionProvider>
  );
}
