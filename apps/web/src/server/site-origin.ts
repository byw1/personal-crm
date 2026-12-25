import 'server-only';
import { headers } from 'next/headers';
import { isHttps } from './session';

/** This site's address, as the browser asked for it. */
export async function siteOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host')?.split(',')[0]?.trim() || h.get('host') || 'localhost';
  return `${(await isHttps()) ? 'https' : 'http'}://${host}`;
}
