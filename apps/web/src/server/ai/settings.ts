/**
 * AI assist settings. Everything here is off until you turn it on in
 * Settings → AI and paste your own Anthropic API key. The key is stored
 * encrypted (AES-256-GCM, keyed from the app secret) in `app_settings`, and
 * only its last four characters are ever shown again.
 *
 * Nothing is sent to Anthropic unless AI is on, a key is saved and the
 * feature asking is switched on. Callers check with `aiReady`.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { getSetting, setSetting, type Database } from '@crm/db';

export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
] as const;
export type AiModel = (typeof AI_MODELS)[number]['id'];
export const DEFAULT_MODEL: AiModel = 'claude-opus-5-5';

export const AI_FEATURES = [
  { id: 'capture', label: 'Quick capture', help: 'Reads what you type into who, how and when.' },
  { id: 'brief', label: 'Catch me up', help: 'A one-paragraph brief on someone before you meet.' },
  { id: 'talk', label: 'Talk about next time', help: 'Suggests topics from your notes.' },
  { id: 'draft', label: 'Check-in texts', help: 'Drafts a short message for you to send.' },
  {
    id: 'debrief',
    label: 'Debriefs and meeting notes',
    help: 'Sorts what you say after a meetup, or a meeting transcript, into notes, reminders and talking points for each person.',
  },
  {
    id: 'plan',
    label: 'Sunday plan',
    help: 'Writes the week plan’s texts from your notes, plus a line on what matters this week.',
  },
  {
    id: 'search',
    label: 'Ask',
    help: 'Search in plain words: “founders in Austin I haven’t seen in 3 months”.',
  },
  {
    id: 'meaning',
    label: 'Search by meaning',
    help: 'Finds notes by what they mean: “who was thinking about leaving their job?”',
  },
  {
    id: 'loops',
    label: 'Open loops',
    help: 'Spots promises in new notes (“I’ll send her the deck”) that the built-in rules miss.',
  },
  {
    id: 'act',
    label: '⌘K commands',
    help: 'Understands bulk commands in your own words when the built-in ones don’t.',
  },
  {
    id: 'scan',
    label: 'Scan cards and badges',
    help: 'Reads a photo of a business card, badge or LinkedIn screenshot into a new person. The photo is sent to Claude.',
  },
] as const;
export type AiFeature = (typeof AI_FEATURES)[number]['id'];

interface Stored {
  enabled?: boolean;
  model?: string;
  /** iv.tag.ciphertext, base64url. */
  key?: string;
  keyHint?: string;
  /** Features switched off; the rest are on. */
  off?: string[];
}

export interface AiSettings {
  enabled: boolean;
  model: AiModel;
  hasKey: boolean;
  /** Last four characters of the saved key, for "key ending in …". */
  keyHint: string | null;
  features: Record<AiFeature, boolean>;
}

const KEY = 'ai';

function read(db: Database): Stored {
  const v = getSetting<Stored>(db, KEY);
  return v && typeof v === 'object' ? v : {};
}

export function getAiSettings(db: Database): AiSettings {
  const s = read(db);
  const off = new Set(s.off ?? []);
  return {
    enabled: s.enabled === true,
    model: AI_MODELS.some((m) => m.id === s.model) ? (s.model as AiModel) : DEFAULT_MODEL,
    hasKey: !!s.key,
    keyHint: s.key ? (s.keyHint ?? null) : null,
    features: Object.fromEntries(AI_FEATURES.map((f) => [f.id, !off.has(f.id)])) as Record<
      AiFeature,
      boolean
    >,
  };
}

/** On, a key saved, and this feature switched on. */
export function aiReady(db: Database, feature: AiFeature): boolean {
  const s = getAiSettings(db);
  return s.enabled && s.hasKey && s.features[feature];
}

function cipherKey(secret: string): Buffer {
  if (!secret || secret.length < 16) throw new Error('The app secret is missing.');
  return createHash('sha256').update(`crm-ai-key:${secret}`).digest();
}

export function encryptKey(apiKey: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cipherKey(secret), iv);
  const body = Buffer.concat([c.update(apiKey, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

export function decryptKey(stored: string, secret: string): string | null {
  try {
    const [iv, tag, body] = stored.split('.').map((p) => Buffer.from(p, 'base64url'));
    if (!iv || !tag || !body) return null;
    const d = createDecipheriv('aes-256-gcm', cipherKey(secret), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** The saved key in plain text, or null when there is none (or the secret changed). */
export function readApiKey(db: Database, secret: string): string | null {
  const s = read(db);
  return s.key ? decryptKey(s.key, secret) : null;
}

export interface AiSettingsInput {
  enabled?: boolean;
  model?: string;
  /** A new key to save. Empty or missing keeps the current one. */
  apiKey?: string | null;
  removeKey?: boolean;
  features?: Partial<Record<AiFeature, boolean>>;
}

export function saveAiSettings(db: Database, input: AiSettingsInput, secret: string): AiSettings {
  const s = read(db);
  const next: Stored = { ...s };
  if (input.enabled !== undefined) next.enabled = input.enabled;
  if (input.model !== undefined && AI_MODELS.some((m) => m.id === input.model)) {
    next.model = input.model;
  }
  const key = input.apiKey?.trim();
  if (input.removeKey) {
    delete next.key;
    delete next.keyHint;
  } else if (key) {
    next.key = encryptKey(key, secret);
    next.keyHint = key.slice(-4);
  }
  if (input.features) {
    const off = new Set(s.off ?? []);
    for (const f of AI_FEATURES) {
      const v = input.features[f.id];
      if (v === true) off.delete(f.id);
      if (v === false) off.add(f.id);
    }
    next.off = [...off];
  }
  setSetting(db, KEY, next);
  return getAiSettings(db);
}
