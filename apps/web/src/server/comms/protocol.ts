/**
 * The parts of the Comms app protocol this CRM speaks, copied from
 * `@comms/plugin-sdk` (MIT) so the CRM has no dependency on Comms. Comms
 * installs the CRM as a remote app by URL, then POSTs signed JSON to it:
 *
 *     Comms-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
 *
 * with the secret it showed once at install. See
 * https://github.com/shifulaboratories/comms/blob/main/docs/plugins.md
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'comms-signature';
/** Signatures older than this are refused, so a captured request can't be replayed later. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** Who a lookup or sync is about, as Comms knows them. */
export interface CommsSubject {
  contactId: string | null;
  name: string | null;
  company: string | null;
  /** Lowercased. */
  emails: string[];
  /** `+15551234567`-ish. */
  phones: string[];
  conversationId?: string | null;
}

export interface ConversationLog {
  conversationId: string;
  number: number | null;
  subject: string;
  status: string;
  url: string | null;
  startedAt: string;
  endedAt: string;
  messages: {
    at: string;
    direction: 'inbound' | 'outbound' | 'note';
    author: string;
    text: string;
  }[];
}

export interface CrmContact {
  externalId: string;
  url?: string;
  name?: string | null;
  company?: string | null;
  emails: string[];
  phones: string[];
  updatedAt?: string;
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export interface Card {
  title: string;
  subtitle?: string;
  url?: string;
  badge?: { label: string; tone?: Tone };
  fields?: { label: string; value: string; href?: string }[];
  itemsTitle?: string;
  items?: { title: string; subtitle?: string; meta?: string; href?: string }[];
}

export interface LookupResult {
  cards: Card[];
  summary?: string;
}

/** The settings Comms keeps for this app and sends with every request. */
export interface CommsAppSettings {
  createPeople?: boolean;
  logConversations?: string;
  pullContacts?: boolean;
  showCard?: boolean;
  [key: string]: string | number | boolean | undefined;
}

export type CommsRequest =
  | { type: 'test'; settings?: CommsAppSettings }
  | { type: 'lookup'; settings?: CommsAppSettings; subject: CommsSubject }
  | { type: 'event'; settings?: CommsAppSettings; event: unknown }
  | { type: 'crm.upsertContact'; settings?: CommsAppSettings; subject: CommsSubject }
  | {
      type: 'crm.logConversation';
      settings?: CommsAppSettings;
      externalId: string;
      log: ConversationLog;
    }
  | { type: 'crm.pullContacts'; settings?: CommsAppSettings; cursor: string | null };

/** Build a `Comms-Signature` value (used by tests and the e2e suite to act as Comms). */
export function signCommsPayload(
  secret: string,
  body: string,
  timestamp = Math.floor(Date.now() / 1000),
): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

/** True when the header is a fresh signature of this exact body with this secret. */
export function verifyCommsSignature(
  secret: string,
  body: string,
  header: string | null | undefined,
  now = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || !header) return false;
  let t = NaN;
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (k === 't') t = Number(v);
    else if (k === 'v1' && v) sigs.push(v);
  }
  if (!Number.isFinite(t) || sigs.length === 0) return false;
  if (Math.abs(now - t) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(
    createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'),
    'utf8',
  );
  return sigs.some((s) => {
    const got = Buffer.from(s, 'utf8');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}
