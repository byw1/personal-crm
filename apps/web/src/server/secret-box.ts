import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { ensureAppSecret } from '@crm/db';

/** Saved secrets (Comms, email, Google) are encrypted with AES-256-GCM, keyed from the app secret. */

/** The app secret (set at boot by instrumentation.ts). */
export function appSecret(): string {
  if (!process.env.APP_SECRET) process.env.APP_SECRET = ensureAppSecret();
  return process.env.APP_SECRET;
}

function cipherKey(secret: string): Buffer {
  if (!secret || secret.length < 16) throw new Error('The app secret is missing.');
  // The prefix is from when this held an API key; changing it would lock saved secrets.
  return createHash('sha256').update(`crm-ai-key:${secret}`).digest();
}

export function encryptSecret(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cipherKey(secret), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

export function decryptSecret(stored: string, secret: string): string | null {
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
