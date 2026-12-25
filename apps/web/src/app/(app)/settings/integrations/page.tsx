import { headers } from 'next/headers';
import { fullName } from '@crm/core/shared';
import { Integrations } from '@/components/integrations';
import { db } from '@/server/db';
import { isHttps, requireUser } from '@/server/session';
import { privatePeople } from '@/server/platform/private';
import { EVENT_TYPES } from '@/server/platform/events';
import { listApiKeys } from '@/server/platform/keys';
import { listWebhooks, recentDeliveries } from '@/server/platform/webhooks';

export const metadata = { title: 'Integrations' };
export const dynamic = 'force-dynamic';

/** API keys, Claude (MCP), the browser extension, Zapier/n8n and webhooks. */
export default async function IntegrationsPage() {
  await requireUser();
  const h = await headers();
  const host = h.get('x-forwarded-host')?.split(',')[0]?.trim() || h.get('host') || 'localhost';
  const origin = `${(await isHttps()) ? 'https' : 'http'}://${host}`;
  const keys = listApiKeys(db()).map((k) => ({
    ...k,
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    expiresAt: k.expiresAt?.toISOString() ?? null,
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
      privatePeople={privatePeople(db()).map((p) => ({ id: p.id, name: fullName(p) }))}
      eventTypes={EVENT_TYPES.map((e) => ({ type: e.type, label: e.label }))}
    />
  );
}
