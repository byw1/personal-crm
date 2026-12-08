import { z } from 'zod';

/**
 * Environment configuration. The goal is one required variable:
 * `DATABASE_URL`. The app secret is generated and stored in the database on
 * first boot, the public URL is derived on Railway, and everything else is
 * configured in the app's Settings rather than here.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1).optional(),

  /** Optional override for the generated secret (keeps the key out of the database). */
  APP_SECRET: z.string().min(16).optional(),

  /** Public URL. Optional: derived from RAILWAY_PUBLIC_DOMAIN, else from the request. */
  APP_URL: z.string().url().optional(),
  RAILWAY_PUBLIC_DOMAIN: z.string().optional(),
  PORT: z.coerce.number().default(3100),

  /** Upgrade backups (see docs/updating.md). */
  CRM_BACKUP_DIR: z.string().optional(),
  CRM_BACKUP_KEEP: z.coerce.number().int().positive().optional(),
  CRM_PG_DUMP: z.string().optional(),
  CRM_ALLOW_DOWNGRADE: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function getEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (source === process.env && cached) return cached;
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}

/** The public base URL, without a trailing slash, when it can be known without a request. */
export function configuredPublicUrl(env: Env = getEnv()): string | null {
  if (env.APP_URL) return env.APP_URL.replace(/\/+$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  return null;
}
