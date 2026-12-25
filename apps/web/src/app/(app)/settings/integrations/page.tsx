import { Integrations } from '@/components/integrations';
import { db } from '@/server/db';
import { requireUser } from '@/server/session';
import { siteOrigin } from '@/server/site-origin';
import { EVENT_TYPES } from '@/server/platform/events';
import { listApiKeys } from '@/server/platform/keys';
import { listWebhooks, recentDeliveries } from '@/server/platform/webhooks';

export const metadata = { title: 'Integrations' };
export const dynamic = 'force-dynamic';

/** API keys, Claude (MCP), the browser extension, Zapier/n8n and webhooks. */
export default async function IntegrationsPage() {
  await requireUser();
  const origin = await siteOrigin();
  const keys = listApiKeys(db()).map((k) => ({
    ...k,
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    createdAt: k.createdAt.toISOString(),
  }));
  const hooks = listWebhooks(db()).map((w) => ({
    ...w,
    deliveries: recentDeliveries(db(), w.id, 5).map((d) => ({
      id: d.id,
      eventType: d.eventType,
      status: d.status,
      responseCode: d.responseCode,
      error: d.error,
      createdAt: d.createdAt.toISOString(),
    })),
  }));
  return (
    <Integrations
      origin={origin}
      keys={keys}
      hooks={hooks}
      eventTypes={EVENT_TYPES.map((e) => ({ type: e.type, label: e.label }))}
    />
  );
}
