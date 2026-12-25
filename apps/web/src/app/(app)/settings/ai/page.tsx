import { redirect } from 'next/navigation';
import { requireUser } from '@/server/session';

/** AI settings became Settings → Claude; old links still work. */
export default async function AiSettingsPage() {
  await requireUser();
  redirect('/settings/claude');
}
