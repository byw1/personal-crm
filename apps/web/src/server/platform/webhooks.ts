import { createHmac, randomBytes } from 'node:crypto';
import { STABLE } from '@crm/brand';
import {
  and,
  asc,
  desc,
  eq,
  lt,
  lte,
  sql,
  webhookDeliveries,
  webhooks,
  type Database,
} from '@crm/db';
import { InputError } from '../model/mutations';
import { isEventType, type EventJson } from './events';

/**
 * Webhooks: POST each event as JSON to a URL you choose (Zapier, n8n, Make,
 * your own script). Signed so the receiver can check it came from here:
 *
 *   CRM-Signature: t=1734339600,v1=<hex HMAC-SHA256 of "<t>.<body>" with the secret>
 *
 * Failed sends are retried after 1, 5 and 30 minutes, then 2 and 12 hours.
 * A hook that fails 20 times in a row is turned off; a 410 Gone answer
 * (Zapier's "unsubscribe") deletes it.
 */

export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 12 * 3_600_000];
const DISABLE_AFTER = 20;

export type Fetch = (url: string, init: RequestInit) => Promise<{ status: number }>;

export interface WebhookInfo {
  id: string;
  url: string;
  description: string | null;
  eventTypes: string[];
  enabled: boolean;
  createdBy: string;
  failures: number;
  createdAt: Date;
}

export function checkUrl(raw: string): string {
  const url = raw.trim();
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new InputError('Enter the full address, starting with https://');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new InputError('Webhooks go to http:// or https:// addresses.');
  }
  if (u.username || u.password) throw new InputError('Leave the user name and password out.');
  return u.toString();
}

function cleanTypes(types: string[] | undefined): string[] {
  const list = [...new Set((types ?? []).map((t) => t.trim()).filter(Boolean))];
  const bad = list.find((t) => !isEventType(t));
  if (bad) throw new InputError(`Unknown event “${bad}”.`);
  return list;
}

export function createWebhook(
  db: Database,
  input: { url: string; eventTypes?: string[]; description?: string | null; createdBy?: string },
): { id: string; secret: string } {
  const url = checkUrl(input.url);
  const eventTypes = cleanTypes(input.eventTypes);
  const secret = `whsec_${randomBytes(24).toString('base64url')}`;
  const id = db
    .insert(webhooks)
    .values({
      url,
      eventTypes,
      secret,
      description: input.description?.trim().slice(0, 120) || null,
      createdBy: input.createdBy ?? 'manual',
    })
    .returning({ id: webhooks.id })
    .get().id;
  return { id, secret };
}

export function listWebhooks(db: Database): WebhookInfo[] {
  return db
    .select({
      id: webhooks.id,
      url: webhooks.url,
      description: webhooks.description,
      eventTypes: webhooks.eventTypes,
      enabled: webhooks.enabled,
      createdBy: webhooks.createdBy,
      failures: webhooks.failures,
      createdAt: webhooks.createdAt,
    })
    .from(webhooks)
    .orderBy(asc(webhooks.createdAt))
    .all();
}

export function webhookSecret(db: Database, id: string): string | null {
  return (
    db.select({ s: webhooks.secret }).from(webhooks).where(eq(webhooks.id, id)).get()?.s ?? null
  );
}

export function setWebhookEnabled(db: Database, id: string, enabled: boolean): void {
  db.update(webhooks)
    .set({ enabled, ...(enabled ? { failures: 0 } : {}) })
    .where(eq(webhooks.id, id))
    .run();
}

export function deleteWebhook(db: Database, id: string): void {
  db.delete(webhooks).where(eq(webhooks.id, id)).run();
}

/** Queue this event for every enabled hook that wants it. */
export function enqueueEvent(db: Database, event: EventJson, now = new Date()): number {
  const hooks = db.select().from(webhooks).where(eq(webhooks.enabled, true)).all();
  let n = 0;
  for (const h of hooks) {
    if (h.eventTypes.length && !h.eventTypes.includes(event.type)) continue;
    db.insert(webhookDeliveries)
      .values({
        webhookId: h.id,
        eventSeq: event.seq,
        eventType: event.type,
        payload: JSON.stringify(event),
        nextAttemptAt: now,
      })
      .run();
    n++;
  }
  return n;
}

/** A sample event, sent by "Send test". */
export function enqueueTest(db: Database, id: string, now = new Date()): void {
  const payload = {
    id: 'evt_test',
    seq: 0,
    type: 'ping',
    occurredAt: now.toISOString(),
    message: 'Test from your CRM. Webhooks are working.',
  };
  db.insert(webhookDeliveries)
    .values({
      webhookId: id,
      eventType: 'ping',
      payload: JSON.stringify(payload),
      nextAttemptAt: now,
    })
    .run();
}

export function sign(secret: string, body: string, at = Date.now()): string {
  const t = Math.floor(at / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

/** Send what's due now. Returns how many were tried. */
export async function sendDueDeliveries(
  db: Database,
  fetchFn: Fetch,
  now = new Date(),
  limit = 25,
): Promise<number> {
  const due = db
    .select({ d: webhookDeliveries, h: webhooks })
    .from(webhookDeliveries)
    .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
    .where(
      and(eq(webhookDeliveries.status, 'pending'), lte(webhookDeliveries.nextAttemptAt, now)),
    )
    .orderBy(asc(webhookDeliveries.nextAttemptAt))
    .limit(limit)
    .all();
  for (const { d, h } of due) {
    if (!h.enabled && d.eventType !== 'ping') {
      db.update(webhookDeliveries)
        .set({ status: 'failed', error: 'Webhook turned off.' })
        .where(eq(webhookDeliveries.id, d.id))
        .run();
      continue;
    }
    let status = 0;
    let error: string | null = null;
    try {
      const res = await fetchFn(h.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'personal-crm-webhooks',
          [STABLE.signatureHeader]: sign(h.secret, d.payload, now.getTime()),
          'x-crm-event': d.eventType,
          'x-crm-delivery': d.id,
        },
        body: d.payload,
        signal: AbortSignal.timeout(10_000),
        redirect: 'manual',
      });
      status = res.status;
      if (status < 200 || status >= 300) error = `Answered ${status}.`;
    } catch (err) {
      error = err instanceof Error ? err.message.slice(0, 200) : 'Could not connect.';
    }
    const attempts = d.attempts + 1;
    if (!error) {
      db.update(webhookDeliveries)
        .set({ status: 'ok', attempts, responseCode: status, error: null, nextAttemptAt: null })
        .where(eq(webhookDeliveries.id, d.id))
        .run();
      if (h.failures) db.update(webhooks).set({ failures: 0 }).where(eq(webhooks.id, h.id)).run();
      continue;
    }
    if (status === 410 && h.createdBy !== 'manual') {
      // The receiver unsubscribed (Zapier does this when a Zap is turned off).
      deleteWebhook(db, h.id);
      continue;
    }
    const delay = RETRY_DELAYS_MS[d.attempts];
    const giveUp = delay === undefined || d.eventType === 'ping';
    db.update(webhookDeliveries)
      .set({
        status: giveUp ? 'failed' : 'pending',
        attempts,
        responseCode: status || null,
        error,
        nextAttemptAt: giveUp ? null : new Date(now.getTime() + delay),
      })
      .where(eq(webhookDeliveries.id, d.id))
      .run();
    if (d.eventType !== 'ping') {
      const failures = h.failures + 1;
      db.update(webhooks)
        .set({ failures, ...(failures >= DISABLE_AFTER ? { enabled: false } : {}) })
        .where(eq(webhooks.id, h.id))
        .run();
    }
  }
  return due.length;
}

export function recentDeliveries(db: Database, webhookId: string, limit = 8) {
  return db
    .select({
      id: webhookDeliveries.id,
      eventType: webhookDeliveries.eventType,
      status: webhookDeliveries.status,
      attempts: webhookDeliveries.attempts,
      responseCode: webhookDeliveries.responseCode,
      error: webhookDeliveries.error,
      createdAt: webhookDeliveries.createdAt,
    })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, webhookId))
    .orderBy(desc(webhookDeliveries.createdAt), desc(sql`rowid`))
    .limit(limit)
    .all();
}

/** Keep two weeks of delivery history. */
export function pruneDeliveries(db: Database, now = Date.now()): void {
  db.delete(webhookDeliveries)
    .where(
      and(
        lt(webhookDeliveries.createdAt, new Date(now - 14 * 86_400_000)),
        sql`${webhookDeliveries.status} <> 'pending'`,
      ),
    )
    .run();
}
