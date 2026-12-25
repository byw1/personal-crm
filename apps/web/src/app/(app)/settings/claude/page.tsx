import { ClaudeSettings } from '@/components/claude-settings';
import { PROMPTS } from '@/lib/claude-prompts';
import { claudeReach, hasOldAiKey } from '@/server/claude-reach';
import { db } from '@/server/db';
import { tailscaleInfo } from '@/server/ops/access';
import { listConnections } from '@/server/platform/connections';
import { webAccessOn } from '@/server/platform/web-access';
import { requireUser } from '@/server/session';
import { siteOrigin } from '@/server/site-origin';

export const metadata = { title: 'Claude' };
export const dynamic = 'force-dynamic';

/** Connect Claude in one click: Desktop, Code, and (if you turn it on) web and phone. */
export default async function ClaudeSettingsPage() {
  await requireUser();
  const origin = await siteOrigin();
  const ts = await tailscaleInfo();
  return (
    <ClaudeSettings
      origin={origin}
      secureOrigin={ts.serving ? ts.url : null}
      reach={claudeReach()}
      connections={listConnections(db()).map((c) => ({
        ...c,
        lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
        expiresAt: c.expiresAt?.toISOString() ?? null,
      }))}
      web={{ on: webAccessOn(db()), funnel: ts.funnel, tailscale: ts.running, url: ts.url }}
      oldKey={hasOldAiKey()}
      prompts={PROMPTS.map((p) => ({ title: p.title, description: p.description }))}
    />
  );
}
