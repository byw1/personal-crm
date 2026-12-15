'use server';

import { revalidatePath } from 'next/cache';
import { parseCapture, todayIn } from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import { resolveCapture, type CapturePreview } from './model/capture';
import { AiError, anthropicComplete } from './ai/client';
import {
  aiParseCapture,
  catchMeUp,
  draftCheckIn,
  suggestTalkingPoints,
  type DraftTone,
} from './ai/features';
import { appSecret, completerFor } from './ai/runtime';
import {
  AI_FEATURES,
  getAiSettings,
  readApiKey,
  saveAiSettings,
  type AiFeature,
  type AiModel,
  type AiSettings,
} from './ai/settings';

/**
 * Server actions for AI assist. Each one checks AI is on (completerFor) and
 * returns `{ ok, value }` or `{ ok: false, error }` with a readable message.
 */

export type AiResult<T> = { ok: true; value: T } | { ok: false; error: string };

async function attempt<T>(fn: () => Promise<T> | T): Promise<AiResult<T>> {
  await requireUser();
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof AiError || err instanceof m.InputError) {
      return { ok: false, error: err.message };
    }
    console.error('[crm] AI assist failed:', err);
    return { ok: false, error: 'Something went wrong asking Claude. Try again.' };
  }
}

const today = () => todayIn();

export async function aiCatchMeUp(personId: string): Promise<AiResult<string>> {
  return attempt(() => catchMeUp(db(), completerFor('brief'), personId, today()));
}

export async function aiSuggestTalkingPoints(personId: string): Promise<AiResult<string[]>> {
  return attempt(() => suggestTalkingPoints(db(), completerFor('talk'), personId, today()));
}

export async function aiAddTalkingPoint(personId: string, body: string): Promise<AiResult<string>> {
  const res = await attempt(() => m.addTalkingPoint(db(), personId, body));
  revalidatePath(`/people/${personId}`);
  return res;
}

export async function aiDraftCheckIn(
  personId: string,
  opts: { tone?: DraftTone; about?: string } = {},
): Promise<AiResult<string>> {
  return attempt(() => draftCheckIn(db(), completerFor('draft'), personId, today(), opts));
}

/**
 * Quick capture read by Claude. Falls back to the rule-based reading when
 * Claude can't be reached, so capture never stops working.
 */
export async function aiPreviewCapture(
  text: string,
): Promise<AiResult<CapturePreview & { source: 'ai' | 'rules'; note?: string }>> {
  return attempt(async () => {
    const rules = parseCapture(text, today());
    try {
      const parsed = await aiParseCapture(completerFor('capture'), text, today(), rules);
      return { ...resolveCapture(db(), parsed), source: 'ai' as const };
    } catch (err) {
      const note = err instanceof AiError ? err.message : 'Claude couldn’t read it.';
      if (!(err instanceof AiError)) console.error('[crm] AI capture failed:', err);
      return { ...resolveCapture(db(), rules), source: 'rules' as const, note };
    }
  });
}

// ─── Settings ─────────────────────────────────────────────────────────────────

export async function loadAiSettings(): Promise<AiSettings> {
  await requireUser();
  return getAiSettings(db());
}

export async function saveAiSettingsAction(input: {
  enabled: boolean;
  model: string;
  apiKey?: string;
  removeKey?: boolean;
  features: Partial<Record<AiFeature, boolean>>;
}): Promise<AiResult<AiSettings>> {
  return attempt(() => {
    const key = input.apiKey?.trim();
    if (key && !/^sk-ant-[\w-]{10,}$/.test(key)) {
      throw new AiError('That doesn’t look like an Anthropic API key (they start with sk-ant-).');
    }
    const features = Object.fromEntries(
      AI_FEATURES.map((f) => [f.id, input.features[f.id] !== false]),
    ) as Record<AiFeature, boolean>;
    const s = saveAiSettings(
      db(),
      {
        enabled: input.enabled,
        model: input.model,
        apiKey: key,
        removeKey: input.removeKey,
        features,
      },
      appSecret(),
    );
    revalidatePath('/', 'layout');
    return s;
  });
}

/** Send one tiny request with the saved key, to check it works. */
export async function testAiKey(): Promise<AiResult<string>> {
  return attempt(async () => {
    const d = db();
    const s = getAiSettings(d);
    const key = readApiKey(d, appSecret());
    if (!key) throw new AiError('Save an API key first.');
    await anthropicComplete(
      key,
      s.model as AiModel,
    )({
      system: 'Reply with the single word: ok',
      prompt: 'ping',
      maxTokens: 1000,
      effort: 'low',
    });
    return `The key works with ${s.model}.`;
  });
}
