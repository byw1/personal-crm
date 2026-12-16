/**
 * The one place that talks to the Anthropic API. Features never import the
 * SDK: they take a `Complete` function, so tests can hand them a fake one and
 * nothing in the test suite ever calls out.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { AiModel } from './settings';

export interface CompleteRequest {
  system: string;
  prompt: string;
  /** A JSON schema: the answer is then JSON text matching it. */
  schema?: Record<string, unknown>;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
  /** A picture to read along with the prompt (base64, no data: prefix). */
  image?: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; data: string };
}

/** Returns Claude's text answer (JSON text when a schema was given). */
export type Complete = (req: CompleteRequest) => Promise<string>;

/** A problem worth showing as is: bad key, no network, Claude declined. */
export class AiError extends Error {}

// Haiku has no server-side refusal fallback; Opus and Sonnet do.
const FALLBACK_MODELS = new Set<string>(['claude-opus-5-5', 'claude-sonnet-5-5']);

export function anthropicComplete(apiKey: string, model: AiModel): Complete {
  // Only the key saved in Settings is used: never a key or token from the environment.
  const client = new Anthropic({ apiKey, authToken: null, maxRetries: 2, timeout: 90_000 });
  return async (req) => {
    let res;
    try {
      res = await client.beta.messages.create({
        model,
        max_tokens: req.maxTokens ?? 4000,
        system: req.system,
        messages: [
          {
            role: 'user',
            content: req.image
              ? [
                  {
                    type: 'image' as const,
                    source: {
                      type: 'base64' as const,
                      media_type: req.image.mediaType,
                      data: req.image.data,
                    },
                  },
                  { type: 'text' as const, text: req.prompt },
                ]
              : req.prompt,
          },
        ],
        output_config: {
          effort: req.effort ?? 'low',
          ...(req.schema ? { format: { type: 'json_schema', schema: req.schema } } : {}),
        },
        ...(FALLBACK_MODELS.has(model)
          ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
          : {}),
      });
    } catch (err) {
      throw toAiError(err);
    }
    if (res.stop_reason === 'refusal') {
      throw new AiError('Claude declined to answer that one.');
    }
    if (res.stop_reason === 'max_tokens') {
      throw new AiError('The answer ran too long. Try again.');
    }
    const text = res.content
      .flatMap((b) => (b.type === 'text' ? [b.text] : []))
      .join('')
      .trim();
    if (!text) throw new AiError('Claude sent back an empty answer. Try again.');
    return text;
  };
}

function toAiError(err: unknown): Error {
  if (err instanceof Anthropic.AuthenticationError) {
    return new AiError('Anthropic turned down the API key. Check it in Settings → AI.');
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new AiError('This API key can’t use that model. Pick another in Settings → AI.');
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new AiError('That model isn’t available to this key. Pick another in Settings → AI.');
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new AiError('Anthropic says slow down (rate limit or credits). Try again shortly.');
  }
  if (err instanceof Anthropic.BadRequestError) {
    return new AiError(`Anthropic couldn’t take that request: ${err.message}`);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new AiError('Couldn’t reach Anthropic. Is this Mac online?');
  }
  if (err instanceof Anthropic.APIError) {
    return new AiError(`Anthropic had a problem (${err.status ?? 'no status'}). Try again.`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

/** Parse JSON text from Claude, or fail with a readable error. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new AiError('Claude’s answer wasn’t in the expected shape. Try again.');
  }
}
