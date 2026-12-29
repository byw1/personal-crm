/**
 * Settings → Google Contacts. Everyone runs their own copy of the CRM, so
 * there's no shared Google app to sign in through: each owner makes a free
 * OAuth client in their own Google account and pastes its ID and secret here.
 * The secret and the sign-in are encrypted with the app secret and never go
 * back to the browser. Stored in `app_settings` under `google`.
 */
import { getSetting, setSetting, type Database } from '@crm/db';
import { decryptSecret, encryptSecret } from '../secret-box';

const KEY = 'google';

/** What to do with someone in Google who isn't here: ask on Suggestions, add them, or leave them. */
export const NEW_PEOPLE = ['ask', 'add', 'ignore'] as const;
export type NewPeople = (typeof NEW_PEOPLE)[number];

export interface GoogleRun {
  at: string;
  ok: boolean;
  error?: string;
  seen: number;
  added: number;
  filled: number;
  pending: number;
}

interface Stored {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  connectedAt?: string;
  /** Google stopped accepting the sign-in; only the owner can fix that. */
  expired?: boolean;
  newPeople?: NewPeople;
  autoFill?: boolean;
  label?: string | null;
  labels?: { id: string; name: string }[];
  last?: GoogleRun | null;
}

export interface GoogleState {
  clientId: string;
  hasSecret: boolean;
  connected: boolean;
  expired: boolean;
  connectedAt: string | null;
  newPeople: NewPeople;
  /** Add missing details to people already here without asking. */
  autoFill: boolean;
  /** Only people with this Google label (`contactGroups/…`), or everyone. */
  label: string | null;
  labels: { id: string; name: string }[];
  last: GoogleRun | null;
}

export class GoogleError extends Error {
  constructor(
    message: string,
    /** Which sentence the settings page shows after a failed sign-in. */
    readonly problem: 'client' | 'scope' = 'client',
  ) {
    super(message);
  }
}

const read = (db: Database): Stored => getSetting<Stored>(db, KEY) ?? {};
/**
 * Read, change and save in one go. The sync runs in the jobs process, so
 * without the lock its answer could put back a sign-in the owner just removed.
 */
const change = (db: Database, next: (s: Stored) => Stored) =>
  db.$client.transaction(() => setSetting(db, KEY, next(read(db)))).immediate();
const write = (db: Database, patch: Partial<Stored>) => change(db, (s) => ({ ...s, ...patch }));

export function googleState(db: Database): GoogleState {
  const s = read(db);
  return {
    clientId: s.clientId ?? '',
    hasSecret: !!s.clientSecret,
    connected: !!s.refreshToken,
    expired: !!s.expired,
    connectedAt: s.connectedAt ?? null,
    newPeople: NEW_PEOPLE.includes(s.newPeople as NewPeople) ? s.newPeople! : 'ask',
    autoFill: s.autoFill !== false,
    label: s.label ?? null,
    labels: s.labels ?? [],
    last: s.last ?? null,
  };
}

export function saveGoogleClient(
  db: Database,
  input: { clientId: string; clientSecret?: string },
  appSecret: string,
): void {
  const clientId = input.clientId.trim();
  const secret = input.clientSecret?.trim();
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId))
    throw new GoogleError('A client ID ends in .apps.googleusercontent.com. Copy it from Google.');
  const s = read(db);
  if (!secret && (!s.clientSecret || s.clientId !== clientId))
    throw new GoogleError('Paste the client secret too.');
  write(db, {
    clientId,
    ...(secret ? { clientSecret: encryptSecret(secret, appSecret) } : {}),
  });
}

/** The client's ID and secret, or null when they aren't saved (or the app secret changed). */
export function googleClient(
  db: Database,
  appSecret: string,
): { clientId: string; clientSecret: string } | null {
  const s = read(db);
  const clientSecret = s.clientSecret ? decryptSecret(s.clientSecret, appSecret) : null;
  return s.clientId && clientSecret ? { clientId: s.clientId, clientSecret } : null;
}

export function saveRefreshToken(db: Database, token: string, appSecret: string): void {
  write(db, {
    refreshToken: encryptSecret(token, appSecret),
    connectedAt: new Date().toISOString(),
    expired: false,
    last: null,
  });
}

export function refreshToken(db: Database, appSecret: string): string | null {
  const s = read(db);
  return s.refreshToken ? decryptSecret(s.refreshToken, appSecret) : null;
}

export const markExpired = (db: Database) => write(db, { expired: true });
export const saveGoogleRun = (db: Database, last: GoogleRun) => write(db, { last });
export const saveGoogleLabels = (db: Database, labels: GoogleState['labels']) =>
  write(db, { labels });

export function saveGoogleOptions(
  db: Database,
  input: { newPeople?: string; autoFill?: boolean; label?: string | null },
): void {
  const s = read(db);
  const patch: Partial<Stored> = {};
  if (input.newPeople !== undefined) {
    if (!NEW_PEOPLE.includes(input.newPeople as NewPeople))
      throw new GoogleError('Pick what to do with new people.');
    patch.newPeople = input.newPeople as NewPeople;
  }
  if (input.autoFill !== undefined) patch.autoFill = input.autoFill;
  if (input.label !== undefined) {
    if (input.label && !(s.labels ?? []).some((l) => l.id === input.label))
      throw new GoogleError('That label isn’t in your Google Contacts any more.');
    patch.label = input.label || null;
  }
  write(db, patch);
}

/** Forget the sign-in. The client stays, so connecting again is one click. */
export function forgetGoogle(db: Database): void {
  change(db, ({ refreshToken: _t, connectedAt: _c, expired: _e, last: _l, ...rest }) => rest);
}
