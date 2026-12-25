import { AppShell } from '@/components/app-shell';
import { db } from '@/server/db';
import { menuSetting } from '@/server/model/menu';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <AppShell menu={menuSetting(db())}>{children}</AppShell>;
}
