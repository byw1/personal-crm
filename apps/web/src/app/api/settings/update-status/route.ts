import { currentUser } from '@/server/session';
import { updateStatus } from '@/server/ops/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Progress of the running update, for the Settings → Updates page to poll. */
export async function GET() {
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const s = updateStatus();
  return Response.json(s ? { state: s.state, step: s.step, error: s.error } : null);
}
