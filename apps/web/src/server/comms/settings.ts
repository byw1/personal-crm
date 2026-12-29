/**
 * The Comms connection, stored in `app_settings` under `comms`:
 *
 * - `secret`: the signing secret Comms showed at install (`cps_…`),
 *   encrypted with the app secret. Without it every POST is refused.
 * - `lastSeenAt`, `lastType`: the last signed request from Comms, for the
 *   settings page ("Connected, last heard from 2 min ago").
 * - `commsUrl`: Comms' own address, from the `Comms-App-Url` header, for
 *   "Open in Comms" links on a person's page.
 */
import { getSetting, setSetting, type Database } from '@crm/db';
import { decryptSecret, encryptSecret } from '../secret-box';

export const COMMS_KEY = 'comms';
/** Comms' signing secrets for remote apps start with this. */
export const SECRET_PREFIX = 'cps_';

interface Stored {
  secret?: string;
  secretHint?: string;
  connectedAt?: number;
  lastSeenAt?: number;
  lastType?: string;
  commsUrl?: string;
  lastError?: string;
  lastErrorAt?: number;
}

export interface CommsState {
  hasSecret: boolean;
  secretHint: string | null;
  connectedAt: Date | null;
  lastSeenAt: Date | null;
  lastType: string | null;
  commsUrl: string | null;
  lastError: string | null;
  lastErrorAt: Date | null;
}

const read = (db: Database): Stored => getSetting<Stored>(db, COMMS_KEY) ?? {};
const date = (ms?: number) => (ms ? new Date(ms) : null);

export function commsState(db: Database): CommsState {
  const s = read(db);
  return {
    hasSecret: Boolean(s.secret),
    secretHint: s.secretHint ?? null,
    connectedAt: date(s.connectedAt),
    lastSeenAt: date(s.lastSeenAt),
    lastType: s.lastType ?? null,
    commsUrl: s.commsUrl ?? null,
    lastError: s.lastError ?? null,
    lastErrorAt: date(s.lastErrorAt),
  };
}

/** The signing secret in plain text, or null when not connected (or the app secret changed). */
export function commsSecret(db: Database, appSecret: string): string | null {
  const s = read(db);
  return s.secret ? decryptSecret(s.secret, appSecret) : null;
}

export function saveCommsSecret(db: Database, secret: string, appSecret: string): CommsState {
  const s = read(db);
  setSetting(db, COMMS_KEY, {
    ...s,
    secret: encryptSecret(secret, appSecret),
    secretHint: secret.slice(-4),
    connectedAt: Date.now(),
    lastError: undefined,
    lastErrorAt: undefined,
  } satisfies Stored);
  return commsState(db);
}

/** Forget the secret: Comms' requests are refused until it's pasted again. */
export function disconnectComms(db: Database): CommsState {
  const s = read(db);
  setSetting(db, COMMS_KEY, { commsUrl: s.commsUrl } satisfies Stored);
  return commsState(db);
}

/** Note a signed request from Comms. Written at most once a minute unless something changed. */
export function noteCommsRequest(
  db: Database,
  type: string,
  commsUrl: string | null,
  error?: string | null,
  now = Date.now(),
): void {
  const s = read(db);
  const url = commsUrl && /^https?:\/\//.test(commsUrl) ? commsUrl.replace(/\/+$/, '') : s.commsUrl;
  const quiet =
    !error &&
    !s.lastError &&
    url === s.commsUrl &&
    s.lastType === type &&
    s.lastSeenAt &&
    now - s.lastSeenAt < 60_000;
  if (quiet) return;
  setSetting(db, COMMS_KEY, {
    ...s,
    lastSeenAt: now,
    lastType: type,
    commsUrl: url,
    lastError: error ?? undefined,
    lastErrorAt: error ? now : undefined,
  } satisfies Stored);
}
