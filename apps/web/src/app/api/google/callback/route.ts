import { currentUser } from '@/server/session';
import { db } from '@/server/db';
import { appSecret } from '@/server/ai/runtime';
import { finishSignIn } from '@/server/google/api';
import { takeSignIn } from '@/server/google/pending';
import { googleSyncNow } from '@/server/google/runner';
import { googleClient, GoogleError, saveRefreshToken } from '@/server/google/settings';

export const dynamic = 'force-dynamic';

/**
 * Where Google sends the owner back after they say yes. The `state` has to be
 * one this app handed out, so another site can't connect its own Google
 * account here.
 */
export async function GET(req: Request): Promise<Response> {
  // Relative, so it lands on whichever address the owner used.
  const go = (to: string) => new Response(null, { status: 303, headers: { Location: to } });
  if (!(await currentUser())) return go('/login');
  const q = new URL(req.url).searchParams;
  const pending = takeSignIn(q.get('state') ?? '');
  const back = (problem: string) => go(`/settings/google?problem=${problem}`);
  if (!pending) return back('expired');
  if (q.get('error')) return back(q.get('error') === 'access_denied' ? 'denied' : 'google');
  const client = googleClient(db(), appSecret());
  if (!client) return back('client');
  try {
    const token = await finishSignIn(client, { ...pending, code: q.get('code') ?? '' });
    saveRefreshToken(db(), token, appSecret());
  } catch (err) {
    if (!(err instanceof GoogleError)) throw err;
    console.error(`[google] sign-in failed: ${err.message}`);
    return back(err.problem);
  }
  void googleSyncNow();
  return go('/settings/google?connected=1');
}
