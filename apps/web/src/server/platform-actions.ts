'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { requireUser } from './session';
import { InputError } from './model/mutations';
import { noteSecurity } from './security-context';
import {
  createApiKey,
  DEFAULT_KEY_DAYS,
  renewApiKey,
  revokeApiKey,
  type KeyScope,
} from './platform/keys';
import {
  createWebhook,
  deleteWebhook,
  enqueueTest,
  setWebhookEnabled,
  webhookSecret,
} from './platform/webhooks';
import { createRule, deleteRule, setRuleEnabled, updateRule } from './platform/rules';
import { platformNow } from './platform/runner';

/**
 * Server actions for Settings → Integrations and the Rules page. Each
 * returns `{ ok, value }` or `{ ok: false, error }` with a readable message.
 */
export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: string };

async function attempt<T>(fn: () => T | Promise<T>, paths: string[]): Promise<ActionResult<T>> {
  await requireUser();
  try {
    const value = await fn();
    for (const p of paths) revalidatePath(p);
    return { ok: true, value };
  } catch (err) {
    if (err instanceof InputError) return { ok: false, error: err.message };
    throw err;
  }
}

const SETTINGS = '/settings/integrations';

export async function createApiKeyAction(
  name: string,
  scope: KeyScope,
  expiresInDays: number | null = DEFAULT_KEY_DAYS,
) {
  return attempt(async () => {
    const made = createApiKey(db(), { name, scope, expiresInDays });
    await noteSecurity({ kind: 'key_made', detail: name.trim(), keyId: made.id });
    return made;
  }, [SETTINGS]);
}

export async function renewApiKeyAction(id: string) {
  return attempt(async () => {
    const name = renewApiKey(db(), id);
    await noteSecurity({ kind: 'key_renewed', detail: name, keyId: id });
  }, [SETTINGS]);
}

export async function revokeApiKeyAction(id: string) {
  return attempt(async () => {
    const name = revokeApiKey(db(), id);
    if (name) await noteSecurity({ kind: 'key_revoked', detail: name, keyId: id });
  }, [SETTINGS]);
}

export async function createWebhookAction(input: {
  url: string;
  eventTypes: string[];
  description?: string;
}) {
  return attempt(() => createWebhook(db(), input), [SETTINGS]);
}

export async function setWebhookEnabledAction(id: string, enabled: boolean) {
  return attempt(() => setWebhookEnabled(db(), id, enabled), [SETTINGS]);
}

export async function deleteWebhookAction(id: string) {
  return attempt(() => deleteWebhook(db(), id), [SETTINGS]);
}

export async function revealWebhookSecretAction(id: string) {
  return attempt(() => webhookSecret(db(), id) ?? '', []);
}

/** Queue a ping and send it now, so the result shows straight away. */
export async function testWebhookAction(id: string) {
  return attempt(async () => {
    enqueueTest(db(), id);
    await platformNow();
  }, [SETTINGS]);
}

export async function saveRuleAction(id: string | null, input: unknown) {
  return attempt(() => {
    if (id) {
      updateRule(db(), id, input);
      return id;
    }
    return createRule(db(), input);
  }, ['/rules']);
}

export async function setRuleEnabledAction(id: string, enabled: boolean) {
  return attempt(() => setRuleEnabled(db(), id, enabled), ['/rules']);
}

export async function deleteRuleAction(id: string) {
  return attempt(() => deleteRule(db(), id), ['/rules']);
}
