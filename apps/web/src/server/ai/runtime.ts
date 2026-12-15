import 'server-only';
import { ensureAppSecret } from '@crm/db';
import { db } from '../db';
import { anthropicComplete, AiError, type Complete } from './client';
import { aiReady, getAiSettings, readApiKey, type AiFeature } from './settings';

/** The secret the API key is encrypted with (set at boot by instrumentation.ts). */
export function appSecret(): string {
  if (!process.env.APP_SECRET) process.env.APP_SECRET = ensureAppSecret();
  return process.env.APP_SECRET;
}

/**
 * A `Complete` for this feature, or an AiError saying why not. This is the
 * gate: with AI off, no key, or the feature switched off, nothing is sent.
 */
export function completerFor(feature: AiFeature): Complete {
  const d = db();
  const s = getAiSettings(d);
  if (!aiReady(d, feature)) {
    throw new AiError(
      !s.enabled || !s.hasKey
        ? 'AI assist is off. Turn it on in Settings → AI.'
        : 'This AI feature is switched off in Settings → AI.',
    );
  }
  const key = readApiKey(d, appSecret());
  if (!key)
    throw new AiError('The saved API key can’t be read any more. Paste it again in Settings → AI.');
  return anthropicComplete(key, s.model);
}

/** Which AI features are ready, for pages deciding what to show. */
export function aiFeatures(): Record<AiFeature, boolean> {
  const d = db();
  const s = getAiSettings(d);
  const on = s.enabled && s.hasKey;
  return Object.fromEntries(Object.entries(s.features).map(([k, v]) => [k, on && v])) as Record<
    AiFeature,
    boolean
  >;
}
