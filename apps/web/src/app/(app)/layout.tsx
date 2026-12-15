import { AppShell } from '@/components/app-shell';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <AppShell>{children}</AppShell>;
}
