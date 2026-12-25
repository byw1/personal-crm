import 'server-only';
import { headers } from 'next/headers';
import { db } from './db';
import { logSecurity, type SecurityEventInput } from './model/security-log';
import { clientKey } from './rate-limit';

/** Where a request came from, as the security log records it. */
export async function requestSource(): Promise<{ address: string; userAgent: string | null }> {
  const h = await headers();
  return { address: clientKey(h), userAgent: h.get('user-agent') };
}

/** Log something the signed-in owner (or someone at the sign-in page) did. */
export async function noteSecurity(e: SecurityEventInput): Promise<void> {
  logSecurity(db(), { ...(await requestSource()), ...e });
}
