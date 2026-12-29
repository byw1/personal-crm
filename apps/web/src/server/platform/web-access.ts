import { getSetting, setSetting, type Database } from '@crm/db';

/**
 * Claude on the web and phone connects from Anthropic's servers, so it needs
 * an address on the internet. That's off unless you turn it on in Settings →
 * Claude, which uses Tailscale Funnel.
 *
 * Funnel can't share only part of a site, so the app does it: Tailscale marks
 * every request that came in from the internet with the header below (and
 * removes it from anything a visitor sends), and `middleware.ts` refuses
 * those everywhere except the few addresses Claude needs. Signing in,
 * approving and every page stay on your own network.
 */
export const FUNNEL_HEADER = 'tailscale-funnel-request';

const KEY = 'claude.web';

export const webAccessOn = (db: Database) => getSetting<boolean>(db, KEY) === true;
export const setWebAccess = (db: Database, on: boolean) => setSetting(db, KEY, on || undefined);

export const fromInternet = (headers: Headers) => headers.has(FUNNEL_HEADER);

/** Refuse internet requests while web access is off, even if Funnel was left on. */
export const internetBlocked = (db: Database, headers: Headers) =>
  fromInternet(headers) && !webAccessOn(db);

export const notHere = () => new Response('Not found', { status: 404 });
