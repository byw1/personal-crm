/**
 * Settings → Email: which mailbox to read and how. The app password is
 * stored encrypted (AES-256-GCM, keyed from the app secret) in
 * `app_settings` under `email`; it's never shown again. Sync progress (the
 * last UID read in each folder) lives under `email.state`.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { getSetting, setSetting, type Database } from '@crm/db';

export const EMAIL_PROVIDERS = [
  {
    id: 'gmail',
    label: 'Gmail or Google Workspace',
    host: 'imap.gmail.com',
    port: 993,
    passwordUrl: 'https://myaccount.google.com/apppasswords',
    passwordHelp:
      'Turn on 2-Step Verification, then create an app password at myaccount.google.com/apppasswords.',
  },
  {
    id: 'icloud',
    label: 'iCloud Mail',
    host: 'imap.mail.me.com',
    port: 993,
    passwordUrl: 'https://account.apple.com/account/manage',
    passwordHelp: 'At account.apple.com, go to Sign-In and Security → App-Specific Passwords.',
  },
  {
    id: 'fastmail',
    label: 'Fastmail',
    host: 'imap.fastmail.com',
    port: 993,
    passwordUrl: 'https://app.fastmail.com/settings/security/apps',
    passwordHelp: 'In Fastmail, go to Settings → Privacy & Security → App passwords.',
  },
  {
    id: 'yahoo',
    label: 'Yahoo Mail',
    host: 'imap.mail.yahoo.com',
    port: 993,
    passwordUrl: 'https://login.yahoo.com/account/security',
    passwordHelp: 'In Yahoo Account Security, choose Generate app password.',
  },
  {
    id: 'other',
    label: 'Other (IMAP)',
    host: '',
    port: 993,
    passwordUrl: null,
    passwordHelp: 'Your provider’s IMAP server and password (an app password if they offer one).',
  },
] as const;
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number]['id'];

interface Stored {
  enabled?: boolean;
  provider?: string;
  host?: string;
  port?: number;
  user?: string;
  /** iv.tag.ciphertext, base64url. */
  password?: string;
  /** Other addresses that are you (aliases, an old address). */
  aliases?: string[];
  logTouches?: boolean;
  radar?: boolean;
  /** How far back the first sync reads. */
  lookbackDays?: number;
}

export interface EmailSettings {
  enabled: boolean;
  provider: EmailProvider;
  host: string;
  port: number;
  user: string;
  hasPassword: boolean;
  aliases: string[];
  logTouches: boolean;
  radar: boolean;
  lookbackDays: number;
}

export interface EmailRun {
  at: string;
  ok: boolean;
  error?: string | null;
  seen: number;
  stored: number;
  logged: number;
  jobChanges: number;
}

export interface EmailState {
  /** Per folder: UIDVALIDITY and the last UID read. */
  folders: Record<string, { uidValidity: string; lastUid: number }>;
  last: EmailRun | null;
  lastOk: string | null;
}

const KEY = 'email';
const STATE_KEY = 'email.state';

function read(db: Database): Stored {
  const v = getSetting<Stored>(db, KEY);
  return v && typeof v === 'object' ? v : {};
}

const isProvider = (p: unknown): p is EmailProvider => EMAIL_PROVIDERS.some((x) => x.id === p);

export function getEmailSettings(db: Database): EmailSettings {
  const s = read(db);
  const provider = isProvider(s.provider) ? s.provider : 'gmail';
  const preset = EMAIL_PROVIDERS.find((p) => p.id === provider)!;
  return {
    enabled: s.enabled === true,
    provider,
    host: provider === 'other' ? (s.host ?? '') : preset.host,
    port: provider === 'other' ? (s.port ?? 993) : preset.port,
    user: s.user ?? '',
    hasPassword: !!s.password,
    aliases: s.aliases ?? [],
    logTouches: s.logTouches !== false,
    radar: s.radar !== false,
    lookbackDays: s.lookbackDays ?? 90,
  };
}

/** Connected and switched on: the scheduler reads the mailbox. */
export function emailReady(db: Database): boolean {
  const s = getEmailSettings(db);
  return s.enabled && s.hasPassword && !!s.user && !!s.host;
}

function cipherKey(secret: string): Buffer {
  if (!secret || secret.length < 16) throw new Error('The app secret is missing.');
  return createHash('sha256').update(`crm-email-password:${secret}`).digest();
}

export function encryptPassword(password: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cipherKey(secret), iv);
  const body = Buffer.concat([c.update(password, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

export function decryptPassword(stored: string, secret: string): string | null {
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

/** The saved password in plain text, for connecting. */
export function readPassword(db: Database, secret: string): string | null {
  const s = read(db);
  return s.password ? decryptPassword(s.password, secret) : null;
}

export interface EmailSettingsInput {
  enabled?: boolean;
  provider?: string;
  host?: string;
  port?: number;
  user?: string;
  /** A new password. Empty keeps the saved one. */
  password?: string | null;
  aliases?: string[];
  logTouches?: boolean;
  radar?: boolean;
  lookbackDays?: number;
}

export class EmailSettingsError extends Error {}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function saveEmailSettings(
  db: Database,
  input: EmailSettingsInput,
  secret: string,
): EmailSettings {
  const s = read(db);
  const next: Stored = { ...s };
  if (input.provider !== undefined) {
    if (!isProvider(input.provider)) throw new EmailSettingsError('Pick your email provider.');
    // A different account starts over from its own history.
    if (input.provider !== s.provider) resetEmailState(db);
    next.provider = input.provider;
  }
  if (input.host !== undefined) next.host = input.host.trim().toLowerCase();
  if (input.port !== undefined) {
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
      throw new EmailSettingsError('That port isn’t right (IMAP over TLS is 993).');
    next.port = input.port;
  }
  if (input.user !== undefined) {
    const user = input.user.trim();
    if (user && !EMAIL_RE.test(user) && (next.provider ?? 'gmail') !== 'other')
      throw new EmailSettingsError('Enter your email address.');
    if (user.toLowerCase() !== (s.user ?? '').toLowerCase()) resetEmailState(db);
    next.user = user;
  }
  // App passwords are shown in groups ("abcd efgh ijkl mnop"); the spaces aren't part of them.
  const raw = input.password ?? '';
  const pw = (next.provider ?? 'gmail') === 'other' ? raw.trim() : raw.replace(/\s+/g, '');
  if (pw) next.password = encryptPassword(pw, secret);
  if (input.aliases !== undefined) {
    const bad = input.aliases.find((a) => !EMAIL_RE.test(a));
    if (bad) throw new EmailSettingsError(`“${bad}” isn’t an email address.`);
    next.aliases = [...new Set(input.aliases.map((a) => a.toLowerCase()))];
  }
  if (input.logTouches !== undefined) next.logTouches = input.logTouches;
  if (input.radar !== undefined) next.radar = input.radar;
  if (input.lookbackDays !== undefined) {
    if (![30, 90, 180, 365].includes(input.lookbackDays))
      throw new EmailSettingsError('Pick how far back to read.');
    next.lookbackDays = input.lookbackDays;
  }
  if (input.enabled !== undefined) next.enabled = input.enabled;
  if (next.provider === 'other' && next.enabled && !next.host)
    throw new EmailSettingsError('Enter your IMAP server, like imap.example.com.');
  setSetting(db, KEY, next);
  return getEmailSettings(db);
}

/** Forget the password and stop reading. Emails already logged stay. */
export function disconnectEmail(db: Database): void {
  const s = read(db);
  delete s.password;
  s.enabled = false;
  setSetting(db, KEY, s);
}

export function getEmailState(db: Database): EmailState {
  const v = getSetting<Partial<EmailState>>(db, STATE_KEY) ?? {};
  return { folders: v.folders ?? {}, last: v.last ?? null, lastOk: v.lastOk ?? null };
}

export function saveEmailState(db: Database, state: EmailState): void {
  setSetting(db, STATE_KEY, state);
}

export function resetEmailState(db: Database): void {
  const s = getEmailState(db);
  saveEmailState(db, { folders: {}, last: s.last, lastOk: s.lastOk });
}

/** Your addresses: the account and its aliases. */
export function myAddresses(db: Database): string[] {
  const s = getEmailSettings(db);
  return [s.user, ...s.aliases].filter((a) => EMAIL_RE.test(a)).map((a) => a.toLowerCase());
}
