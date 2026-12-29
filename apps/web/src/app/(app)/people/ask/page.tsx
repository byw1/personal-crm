import { redirect } from 'next/navigation';
import { requireUser } from '@/server/session';

/** "Ask" became search by meaning; old links still work. */
export default async function AskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUser();
  const raw = (await searchParams).q;
  const q = Array.isArray(raw) ? raw[0] : raw;
  redirect(q ? `/people/meaning?q=${encodeURIComponent(q)}` : '/people/meaning');
}
