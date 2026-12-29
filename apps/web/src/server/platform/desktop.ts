import { randomBytes } from 'node:crypto';
import { APP_VERSION, type Database } from '@crm/db';
import { BRAND } from '@crm/brand';
import { createApiKey, hashKey, type KeyScope } from './keys';
import { DESKTOP_PROXY } from './desktop-proxy';
import { zip } from './zip';

/**
 * The Claude Desktop extension (`.mcpb`: a zip with a manifest and a small
 * Node script Claude Desktop runs). The download holds a one-time setup code,
 * not a key: the script swaps it for a key the first time it runs and keeps
 * that in your home folder. A copy left in Downloads is soon worthless.
 */
const SETUP_TTL_MS = 30 * 60_000;

// One process serves the app; on globalThis because Next.js loads routes separately.
const g = globalThis as typeof globalThis & {
  __crmDesktopCodes?: Map<string, { scope: KeyScope; expires: number }>;
};
const codes = (g.__crmDesktopCodes ??= new Map());

export function newSetupCode(scope: KeyScope, now = Date.now()): string {
  for (const [k, v] of codes) if (v.expires < now) codes.delete(k);
  const code = randomBytes(32).toString('base64url');
  codes.set(hashKey(code), { scope, expires: now + SETUP_TTL_MS });
  return code;
}

/** Swap a setup code for a key, once. */
export function claimSetupCode(db: Database, code: string, now = Date.now()): string | null {
  const hash = hashKey(code);
  const entry = codes.get(hash);
  codes.delete(hash);
  if (!entry || entry.expires < now) return null;
  return createApiKey(db, { name: 'Claude Desktop', scope: entry.scope }).key;
}

export function desktopBundle(origin: string, code: string): Buffer {
  const manifest = {
    manifest_version: '0.3',
    name: BRAND.slug,
    display_name: BRAND.name,
    version: APP_VERSION,
    description: 'Your people, notes and check-ins from your own CRM.',
    author: { name: BRAND.name },
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/server/index.js'],
        env: { CRM_URL: origin, CRM_SETUP_CODE: code },
      },
    },
    tools_generated: true,
    prompts_generated: true,
    compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=18.0.0' } },
  };
  const utf8 = (s: string) => new TextEncoder().encode(s);
  return zip([
    ['manifest.json', utf8(JSON.stringify(manifest, null, 2))],
    ['server/index.js', utf8(DESKTOP_PROXY)],
  ]);
}
