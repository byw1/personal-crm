/**
 * The endpoint Comms installs by URL (`/api/comms`). A GET returns the app's
 * manifest; a POST is a signed call to one of the hooks. Kept apart from the
 * Next route so tests can drive it with a plain `Request`.
 */
import { BRAND } from '@crm/brand';
import { PACKAGE_VERSION, type Database } from '@crm/db';
import { InputError } from '../model/mutations';
import {
  SIGNATURE_HEADER,
  verifyCommsSignature,
  type CommsAppSettings,
  type CommsRequest,
} from './protocol';
import { commsSecret, noteCommsRequest } from './settings';
import {
  CommsError,
  logCommsConversation,
  lookupForComms,
  pullCommsContacts,
  upsertCommsContact,
} from './sync';

/** Comms keys installations by this id. It must never change, even if the app is renamed. */
export const COMMS_APP_ID = 'personal-crm';
/** The biggest request Comms should ever send (a long conversation log). */
const MAX_BODY_BYTES = 2_000_000;

export function commsManifest() {
  return {
    id: COMMS_APP_ID,
    name: BRAND.name,
    version: PACKAGE_VERSION,
    description:
      'Your personal CRM next to every conversation: closed conversations are logged as touches, and names and companies stay in step both ways.',
    homepage: `https://github.com/${BRAND.repo}`,
    category: 'crm',
    capabilities: ['lookup', 'crm'],
    settings: [
      {
        key: 'createPeople',
        label: `Add new people to ${BRAND.name}`,
        type: 'boolean',
        default: true,
        help: 'When a conversation closes with someone who isn’t in the CRM yet. They’re tagged “Comms”.',
      },
      {
        key: 'logConversations',
        label: 'Log conversations as touches',
        type: 'select',
        default: 'on_close',
        options: [
          { value: 'on_close', label: 'When a conversation is closed' },
          { value: 'off', label: 'Don’t log' },
        ],
      },
      {
        key: 'pullContacts',
        label: `Update Comms names and companies from ${BRAND.name}`,
        type: 'boolean',
        default: true,
      },
      {
        key: 'showCard',
        label: `Show the ${BRAND.name} card next to conversations`,
        type: 'boolean',
        default: true,
      },
    ],
  };
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export interface CommsHandlerOptions {
  db: Database;
  appSecret: string;
  /** Where links to people point (the CRM's public address). */
  baseUrl: string;
  now?: Date;
}

export async function handleCommsRequest(
  req: Request,
  opts: CommsHandlerOptions,
): Promise<Response> {
  if (req.method === 'GET') return json(commsManifest());
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const length = Number(req.headers.get('content-length') ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 413);
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 413);

  const { db } = opts;
  const secret = commsSecret(db, opts.appSecret);
  if (!secret) {
    return json(
      {
        error: `${BRAND.name} isn’t connected yet. Paste the signing secret Comms showed you in ${BRAND.name} → Settings → Comms.`,
      },
      401,
    );
  }
  if (!verifyCommsSignature(secret, raw, req.headers.get(SIGNATURE_HEADER))) {
    return json(
      {
        error: `Signature didn’t match. Paste the signing secret again in ${BRAND.name} → Settings → Comms (or rotate it in Comms and paste the new one).`,
      },
      401,
    );
  }

  let body: CommsRequest;
  try {
    body = JSON.parse(raw) as CommsRequest;
  } catch {
    return json({ error: 'Body must be JSON' }, 400);
  }
  const settings: CommsAppSettings = body.settings ?? {};
  const commsUrl = req.headers.get('comms-app-url');
  const note = (error?: string) => {
    try {
      noteCommsRequest(db, body.type, commsUrl, error);
    } catch (err) {
      console.error('[crm] Could not record the Comms request:', err);
    }
  };

  try {
    let result: unknown;
    switch (body.type) {
      case 'test': {
        const n = db.$client
          .prepare('select count(*) as n from people where deleted_at is null and private = 0')
          .get() as { n: number };
        result = {
          ok: true,
          message: `Connected to ${BRAND.name} (${n.n} ${n.n === 1 ? 'person' : 'people'}).`,
        };
        break;
      }
      case 'lookup':
        result = lookupForComms(db, body.subject, settings, opts.baseUrl, opts.now);
        break;
      case 'crm.upsertContact':
        result = upsertCommsContact(db, body.subject, settings, opts.baseUrl);
        break;
      case 'crm.logConversation':
        logCommsConversation(db, body.externalId, body.log, settings, opts.now);
        result = { ok: true };
        break;
      case 'crm.pullContacts':
        result = pullCommsContacts(db, body.cursor ?? null, settings, opts.baseUrl, opts.now);
        break;
      case 'event':
        result = { ok: true }; // not subscribed to events; accept and ignore
        break;
      default:
        return json({ error: 'Unknown request type' }, 400);
    }
    note();
    return json(result);
  } catch (err) {
    if (err instanceof CommsError || err instanceof InputError) {
      note(err.message);
      return json({ error: err.message }, 422);
    }
    console.error('[crm] Comms request failed:', err);
    note('Something went wrong in the CRM. Its log has the details.');
    return json({ error: 'Something went wrong in the CRM.' }, 500);
  }
}
