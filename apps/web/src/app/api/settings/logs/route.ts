import { BRAND } from '@crm/brand';
import { currentUser } from '@/server/session';
import { recentErrors } from '@/server/ops/errors';
import { runPaths } from '@/server/ops/runtime';
import { readTail } from '@/server/ops/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The logs as one text file, for Settings → Status → Download logs. */
export async function GET() {
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const p = runPaths();
  const parts: [string, string][] = [
    [
      'Recent errors (this process)',
      recentErrors()
        .map((e) => `${e.at} ${e.message}`)
        .join('\n'),
    ],
    ['crm.log.1', readTail(`${p.appLog}.1`, 2 * 1024 * 1024)],
    ['crm.log', readTail(p.appLog, 4 * 1024 * 1024)],
    ['supervisor.log', readTail(p.supervisorLog, 512 * 1024)],
    ['update.log', readTail(p.updateLog, 1024 * 1024)],
  ];
  const body = parts
    .filter(([, text]) => text.trim())
    .map(([name, text]) => `===== ${name} =====\n${text.trimEnd()}\n`)
    .join('\n');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return new Response(
    body || 'No logs yet. Logs are written when the CRM runs as a Mac service.\n',
    {
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="${BRAND.slug}-logs-${stamp}.txt"`,
      },
    },
  );
}
