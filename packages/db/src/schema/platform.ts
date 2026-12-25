import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { genId, instant, nowMs, timestamps } from './_helpers.js';

/**
 * The public API, webhooks and rules (docs/api.md, docs/rules.md).
 *
 * API keys: `crm_<prefix>_<secret>`. Only the SHA-256 of the whole key is
 * kept; the prefix is stored to show which key is which. `scope` is `read`
 * (look only) or `write` (look and change).
 */
export const apiKeys = sqliteTable(
  'api_keys',
  {
    id: text('id').primaryKey().$defaultFn(genId('key')),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    scope: text('scope', { enum: ['read', 'write'] })
      .notNull()
      .default('write'),
    lastUsedAt: instant('last_used_at'),
    /** Null: never expires. */
    expiresAt: instant('expires_at'),
    /** How long it was made for, so Renew adds the same again. */
    lifetimeDays: integer('lifetime_days'),
    revokedAt: instant('revoked_at'),
    ...timestamps,
  },
  (t) => [index('api_keys_prefix_idx').on(t.prefix)],
);

/**
 * An app connected with one click (OAuth) instead of a pasted key: Claude
 * Code, or Claude on the web and phone. Each one belongs to an ordinary
 * `api_keys` row, which holds its name and access and is what you revoke;
 * this row holds only the hashes of its short-lived tokens.
 */
export const oauthGrants = sqliteTable(
  'oauth_grants',
  {
    id: text('id').primaryKey().$defaultFn(genId('grt')),
    keyId: text('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    accessHash: text('access_hash').notNull().unique(),
    accessExpiresAt: instant('access_expires_at').notNull(),
    refreshHash: text('refresh_hash').notNull().unique(),
    /** The refresh token before this one: seeing it again late means it was copied. */
    prevRefreshHash: text('prev_refresh_hash'),
    rotatedAt: instant('rotated_at').notNull(),
    ...timestamps,
  },
  (t) => [
    index('oauth_grants_key_idx').on(t.keyId),
    index('oauth_grants_prev_idx').on(t.prevRefreshHash),
  ],
);

/**
 * Something that happened, written by database triggers (migration 0006) so
 * every way of changing data is caught: pages, the API, imports, the Mac
 * app. Only recorded while something listens (a live API key, an enabled
 * webhook or rule), and pruned after 30 days. `seq` is the cursor for
 * `GET /api/v1/events?after=` and for the runner.
 *
 * `depth` counts how many rules led to this event, so a rule that tags
 * someone can't set off an endless chain.
 */
export const events = sqliteTable(
  'events',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    type: text('type').notNull(),
    /** The person it's about, when there is one. */
    personId: text('person_id'),
    /** The touch, note, reminder or tag the event is about. */
    subjectId: text('subject_id'),
    depth: integer('depth').notNull().default(0),
    createdAt: instant('created_at').notNull().default(nowMs),
  },
  (t) => [index('events_created_idx').on(t.createdAt)],
);

/** Where to POST events. Signed with HMAC-SHA256 of the body (`CRM-Signature`). */
export const webhooks = sqliteTable('webhooks', {
  id: text('id').primaryKey().$defaultFn(genId('hook')),
  url: text('url').notNull(),
  /** Shown next to the URL ("Zapier: new people"). */
  description: text('description'),
  /** Event types to send; empty means all of them. */
  eventTypes: text('event_types', { mode: 'json' }).$type<string[]>().notNull().default([]),
  secret: text('secret').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  /** Made by `POST /api/v1/hooks` (Zapier, n8n), not by hand. */
  createdBy: text('created_by').notNull().default('manual'),
  /** Delivery failures in a row; at 20 the hook is turned off. */
  failures: integer('failures').notNull().default(0),
  ...timestamps,
});

/** One try at sending one event to one webhook, kept 14 days. */
export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey().$defaultFn(genId('dlv')),
    webhookId: text('webhook_id')
      .notNull()
      .references(() => webhooks.id, { onDelete: 'cascade' }),
    eventSeq: integer('event_seq'),
    eventType: text('event_type').notNull(),
    payload: text('payload').notNull(),
    status: text('status', { enum: ['pending', 'ok', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: instant('next_attempt_at'),
    responseCode: integer('response_code'),
    error: text('error'),
    ...timestamps,
  },
  (t) => [
    index('webhook_deliveries_hook_idx').on(t.webhookId, t.createdAt),
    index('webhook_deliveries_due_idx').on(t.status, t.nextAttemptAt),
  ],
);

/**
 * "When ... if ... then ...". `trigger` is an event type, `conditions` and
 * `actions` are JSON checked by apps/web/src/server/platform/rules.ts.
 */
export const rules = sqliteTable('rules', {
  id: text('id').primaryKey().$defaultFn(genId('rule')),
  name: text('name').notNull(),
  trigger: text('trigger').notNull(),
  conditions: text('conditions', { mode: 'json' }).$type<unknown[]>().notNull().default([]),
  actions: text('actions', { mode: 'json' }).$type<unknown[]>().notNull().default([]),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  runCount: integer('run_count').notNull().default(0),
  lastRunAt: instant('last_run_at'),
  lastError: text('last_error'),
  ...timestamps,
});
