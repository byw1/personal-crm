/**
 * Google sign-in (OAuth 2.0 with PKCE) and reading Google Contacts through
 * the People API. Read-only: the only permission asked for is
 * `contacts.readonly`.
 */
import { createHash, randomBytes } from 'node:crypto';
import { emptyContact, parseBirthday, type ContactDetail } from '@crm/core';
import type { SyncedContact } from '../model/sync';
import { GoogleError } from './settings';

export const CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';

/** Google's addresses. The tests point all of them at a stand-in. */
export function endpoints() {
  const test = process.env.CRM_GOOGLE_TEST_URL;
  return test
    ? { auth: `${test}/auth`, token: `${test}/token`, revoke: `${test}/revoke`, people: test }
    : {
        auth: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        revoke: 'https://oauth2.googleapis.com/revoke',
        people: 'https://people.googleapis.com',
      };
}

/** The sign-in has ended for good: revoked, or a week old with the Google app still in Testing. */
export class SignInExpired extends GoogleError {}

/**
 * Whether Google will send the owner back to this address: https with a real
 * domain name, or this same computer. Plain http and bare IPs are refused.
 */
export function canRedirectTo(origin: string): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return true;
  return (
    u.protocol === 'https:' &&
    u.hostname.includes('.') &&
    !/^[\d.]+$/.test(u.hostname) &&
    !/\.(local|lan|home|internal)$/.test(u.hostname)
  );
}

export interface SignInStart {
  url: string;
  state: string;
  verifier: string;
}

export function startSignIn(clientId: string, redirectUri: string): SignInStart {
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: CONTACTS_SCOPE,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // Offline and consent: without both, Google doesn't hand out a lasting sign-in twice.
    access_type: 'offline',
    prompt: 'consent',
  });
  return { url: `${endpoints().auth}?${q}`, state, verifier };
}

async function call(url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new GoogleError('Google couldn’t be reached. Check the internet connection.');
  }
  const body: unknown = await res.json().catch(() => null);
  return { status: res.status, body };
}

interface TokenReply {
  access_token?: string;
  refresh_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function token(form: Record<string, string>): Promise<TokenReply> {
  const { status, body } = await call(endpoints().token, {
    method: 'POST',
    body: new URLSearchParams(form),
  });
  const t = (body ?? {}) as TokenReply;
  if (status === 200 && t.access_token) return t;
  if (t.error === 'invalid_grant')
    throw new SignInExpired('Google ended the sign-in. Connect again.');
  if (t.error === 'invalid_client' || t.error === 'unauthorized_client')
    throw new GoogleError('Google doesn’t know that client ID and secret. Check both.');
  throw new GoogleError(
    `Google said no: ${t.error_description ?? t.error ?? `error ${status}`}`.slice(0, 300),
  );
}

export interface Client {
  clientId: string;
  clientSecret: string;
}

/** Trade the code Google sent back for a lasting sign-in. */
export async function finishSignIn(
  c: Client,
  input: { code: string; verifier: string; redirectUri: string },
): Promise<string> {
  const t = await token({
    grant_type: 'authorization_code',
    client_id: c.clientId,
    client_secret: c.clientSecret,
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectUri,
  });
  if (!t.scope?.split(' ').includes(CONTACTS_SCOPE))
    throw new GoogleError('The contacts box wasn’t ticked.', 'scope');
  if (!t.refresh_token) throw new GoogleError('Google didn’t give a lasting sign-in. Try again.');
  return t.refresh_token;
}

export const accessToken = async (c: Client, refresh: string): Promise<string> =>
  (
    await token({
      grant_type: 'refresh_token',
      client_id: c.clientId,
      client_secret: c.clientSecret,
      refresh_token: refresh,
    })
  ).access_token!;

/** Tell Google to end the sign-in. Best effort: it's forgotten here either way. */
export async function revoke(refresh: string): Promise<void> {
  await call(endpoints().revoke, {
    method: 'POST',
    body: new URLSearchParams({ token: refresh }),
  }).catch(() => {});
}

// ─── Reading contacts ─────────────────────────────────────────────────────────

interface Field {
  value?: string;
  type?: string;
  formattedType?: string;
  metadata?: { primary?: boolean };
}
export interface GooglePerson {
  resourceName?: string;
  names?: (Field & {
    givenName?: string;
    middleName?: string;
    familyName?: string;
    displayName?: string;
  })[];
  nicknames?: Field[];
  organizations?: (Field & { name?: string; title?: string; current?: boolean })[];
  emailAddresses?: Field[];
  phoneNumbers?: Field[];
  urls?: Field[];
  addresses?: (Field & {
    formattedValue?: string;
    city?: string;
    region?: string;
    country?: string;
  })[];
  birthdays?: (Field & { date?: { year?: number; month?: number; day?: number }; text?: string })[];
  biographies?: Field[];
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[];
}

const FIELDS =
  'names,nicknames,organizations,emailAddresses,phoneNumbers,urls,addresses,birthdays,biographies,memberships';

const main = <T extends Field>(list: T[] | undefined): T | undefined =>
  list?.find((x) => x.metadata?.primary) ?? list?.[0];

const details = (list: Field[] | undefined): ContactDetail[] =>
  (list ?? []).flatMap((f) =>
    f.value?.trim()
      ? [{ value: f.value.trim(), label: (f.formattedType ?? f.type)?.toLowerCase() || null }]
      : [],
  );

/** One Google contact in the import shape. Null for one with nothing to call it by. */
export function fromGooglePerson(
  p: GooglePerson,
  labels: Map<string, string> = new Map(),
): SyncedContact | null {
  if (!p.resourceName) return null;
  const c = emptyContact();
  const n = main(p.names);
  c.firstName = [n?.givenName, n?.middleName].filter(Boolean).join(' ');
  c.lastName = n?.familyName || null;
  if (!c.firstName && c.lastName) {
    c.firstName = c.lastName;
    c.lastName = null;
  }
  if (!c.firstName) c.firstName = n?.displayName ?? '';
  c.nickname = main(p.nicknames)?.value ?? null;
  const job = p.organizations?.find((o) => o.current && o.name) ?? main(p.organizations);
  c.company = job?.name ?? null;
  c.title = job?.title ?? null;
  // Google keeps shops and call centres as a company with no name.
  if (!c.firstName) return null;
  c.emails = details(p.emailAddresses);
  c.phones = details(p.phoneNumbers);
  c.links = details(p.urls);
  for (const a of p.addresses ?? []) {
    const value = a.formattedValue?.replace(/\s*\n\s*/g, ', ').trim();
    if (value) c.addresses.push({ value, label: a.type?.toLowerCase() || null });
    if (!c.city && a.city) {
      c.city = a.city;
      c.region = a.region ?? null;
      c.country = a.country ?? null;
    }
  }
  const b = main(p.birthdays);
  if (b?.date?.month && b.date.day)
    c.birthday = { month: b.date.month, day: b.date.day, year: b.date.year || null };
  else if (b?.text) c.birthday = parseBirthday(b.text);
  c.note = main(p.biographies)?.value ?? null;
  c.groups = (p.memberships ?? []).flatMap(
    (m) => labels.get(m.contactGroupMembership?.contactGroupResourceName ?? '') ?? [],
  );
  return { ...c, id: p.resourceName };
}

async function get<T>(token: string, path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const { status, body } = await call(`${endpoints().people}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (status === 200) return body as T;
    const err = (
      body as {
        error?: { message?: string; status?: string; details?: { reason?: string }[] };
      } | null
    )?.error;
    if ((status === 429 || status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    if (status === 401) throw new SignInExpired('Google ended the sign-in. Connect again.');
    if (err?.details?.some((d) => d.reason === 'SERVICE_DISABLED'))
      throw new GoogleError(
        'The People API isn’t turned on in your Google project (step 1). Turn it on, wait a minute, then sync.',
      );
    if (status === 429) throw new GoogleError('Google asked for a break. It’ll try again later.');
    throw new GoogleError(`Google said no: ${err?.message ?? `error ${status}`}`.slice(0, 300));
  }
}

/** Follow the pages, refusing to go round for ever. */
async function pages<R extends { nextPageToken?: string }>(
  token: string,
  path: string,
  take: (r: R) => void,
): Promise<void> {
  let next: string | undefined;
  for (let i = 0; i < 100; i++) {
    const r: R = await get<R>(
      token,
      `${path}${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`,
    );
    take(r);
    next = r.nextPageToken;
    if (!next) return;
  }
  throw new GoogleError('Google kept sending more pages than it should.');
}

export interface GoogleBook {
  labels: { id: string; name: string }[];
  people: GooglePerson[];
}

/** Everyone in Google Contacts, and the owner's labels. "Other contacts" isn't included. */
export async function readGoogleContacts(token: string): Promise<GoogleBook> {
  const out: GoogleBook = { labels: [], people: [] };
  await pages<{
    nextPageToken?: string;
    contactGroups?: { resourceName: string; name: string; groupType: string }[];
  }>(token, '/v1/contactGroups?pageSize=1000', (r) => {
    for (const g of r.contactGroups ?? [])
      if (g.groupType === 'USER_CONTACT_GROUP')
        out.labels.push({ id: g.resourceName, name: g.name });
  });
  await pages<{ nextPageToken?: string; connections?: GooglePerson[] }>(
    token,
    `/v1/people/me/connections?pageSize=1000&personFields=${FIELDS}`,
    (r) => out.people.push(...(r.connections ?? [])),
  );
  return out;
}
