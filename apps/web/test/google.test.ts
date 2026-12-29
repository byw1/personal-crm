import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  contactMethods,
  createDb,
  eq,
  getSetting,
  isNull,
  openSqlite,
  people,
  upgradeOpen,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import {
  canRedirectTo,
  CONTACTS_SCOPE,
  finishSignIn,
  fromGooglePerson,
  readGoogleContacts,
  startSignIn,
  type GooglePerson,
} from '../src/server/google/api';
import {
  forgetGoogle,
  googleClient,
  googleState,
  refreshToken,
  saveGoogleClient,
  saveGoogleOptions,
  saveRefreshToken,
} from '../src/server/google/settings';
import { applyGoogleBook, syncGoogle } from '../src/server/google/sync';
import {
  acceptSuggestion,
  dismissSuggestion,
  pendingSuggestions,
  syncAppleContacts,
} from '../src/server/model/sync';

const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));
const SECRET = 'an-app-secret-for-tests-only';
const CLIENT = { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-x' };

let db: Database;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});
afterEach(() => vi.unstubAllGlobals());

const ada: GooglePerson = {
  resourceName: 'people/c1',
  names: [{ givenName: 'Ada', familyName: 'Lovelace', metadata: { primary: true } }],
  emailAddresses: [{ value: 'ada@x.com', type: 'work' }],
  phoneNumbers: [{ value: '+1 512 555 0100', type: 'mobile' }],
  organizations: [{ name: 'Old Co' }, { name: 'Engines', title: 'Lead', current: true }],
  addresses: [{ formattedValue: '1 Elm\nAustin', city: 'Austin', region: 'TX', type: 'home' }],
  birthdays: [{ date: { month: 12, day: 10 } }],
  biographies: [{ value: 'Met at a fair' }],
  memberships: [{ contactGroupMembership: { contactGroupResourceName: 'contactGroups/f' } }],
};
const bob: GooglePerson = { resourceName: 'people/c2', names: [{ displayName: 'Bob' }] };
const labels = [{ id: 'contactGroups/f', name: 'Friends' }];
const live = () => db.select().from(people).where(isNull(people.deletedAt)).all();

/** Answer Google's addresses from a table, and keep what was asked. */
function google(routes: Record<string, () => [number, unknown]>) {
  const asked: { url: string; body: string }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    asked.push({ url, body: String(init?.body ?? '') });
    const hit = Object.entries(routes).find(([k]) => url.includes(k));
    const [status, body] = hit ? hit[1]() : [404, {}];
    return new Response(JSON.stringify(body), { status });
  });
  return asked;
}

describe('signing in', () => {
  it('knows which addresses Google sends people back to', () => {
    for (const ok of ['http://localhost:3100', 'http://127.0.0.1:3100', 'https://mac.tail1.ts.net'])
      expect(canRedirectTo(ok), ok).toBe(true);
    for (const no of [
      'http://192.168.1.5:3100',
      'https://192.168.1.5',
      'http://mac.local:3100',
      'https://mac',
      'https://mac.local',
      'nonsense',
    ])
      expect(canRedirectTo(no), no).toBe(false);
  });

  it('asks for contacts only, read-only, with PKCE', () => {
    const s = startSignIn(CLIENT.clientId, 'http://localhost:3100/api/google/callback');
    const q = new URL(s.url).searchParams;
    expect(q.get('scope')).toBe(CONTACTS_SCOPE);
    expect(q.get('state')).toBe(s.state);
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).not.toContain(s.verifier);
    expect(q.get('access_type')).toBe('offline');
  });

  it('needs the contacts box ticked', async () => {
    const input = { code: 'c', verifier: 'v', redirectUri: 'r' };
    google({ '/token': () => [200, { access_token: 'a', refresh_token: 'r', scope: 'openid' }] });
    await expect(finishSignIn(CLIENT, input)).rejects.toMatchObject({ problem: 'scope' });
    google({
      '/token': () => [200, { access_token: 'a', refresh_token: 'r', scope: CONTACTS_SCOPE }],
    });
    expect(await finishSignIn(CLIENT, input)).toBe('r');
  });

  it('keeps the secret and sign-in encrypted, and forgets the sign-in', () => {
    expect(() => saveGoogleClient(db, { clientId: 'nope', clientSecret: 'x' }, SECRET)).toThrow();
    expect(() => saveGoogleClient(db, { clientId: CLIENT.clientId }, SECRET)).toThrow(/secret/);
    saveGoogleClient(db, CLIENT, SECRET);
    saveRefreshToken(db, 'refresh-me', SECRET);
    const raw = JSON.stringify(getSetting(db, 'google'));
    expect(raw).not.toContain('GOCSPX');
    expect(raw).not.toContain('refresh-me');
    expect(JSON.stringify(googleState(db))).not.toMatch(/refresh-me|GOCSPX/);
    expect(refreshToken(db, SECRET)).toBe('refresh-me');
    forgetGoogle(db);
    expect(refreshToken(db, SECRET)).toBeNull();
    expect(googleClient(db, SECRET)).toEqual(CLIENT);
  });
});

describe('reading contacts', () => {
  it('turns a Google contact into ours', () => {
    expect(fromGooglePerson(ada, new Map([['contactGroups/f', 'Friends']]))).toMatchObject({
      id: 'people/c1',
      firstName: 'Ada',
      lastName: 'Lovelace',
      company: 'Engines',
      title: 'Lead',
      phones: [{ value: '+1 512 555 0100', label: 'mobile' }],
      addresses: [{ value: '1 Elm, Austin', label: 'home' }],
      city: 'Austin',
      birthday: { month: 12, day: 10, year: null },
      note: 'Met at a fair',
      groups: ['Friends'],
    });
    expect(fromGooglePerson({ resourceName: 'x', organizations: [{ name: 'Pizza' }] })).toBeNull();
  });

  it('follows the pages and explains the People API being off', async () => {
    const asked = google({
      'pageToken=2': () => [200, { connections: [bob] }],
      '/connections': () => [200, { connections: [ada], nextPageToken: '2' }],
      '/contactGroups': () => [
        200,
        {
          contactGroups: [
            { resourceName: 'contactGroups/f', name: 'Friends', groupType: 'USER_CONTACT_GROUP' },
            {
              resourceName: 'contactGroups/starred',
              name: 'starred',
              groupType: 'SYSTEM_CONTACT_GROUP',
            },
          ],
        },
      ],
    });
    const book = await readGoogleContacts('t');
    expect(book.people).toHaveLength(2);
    expect(book.labels).toEqual(labels);
    expect(asked).toHaveLength(3);
    google({
      '/contactGroups': () => [403, { error: { details: [{ reason: 'SERVICE_DISABLED' }] } }],
    });
    await expect(readGoogleContacts('t')).rejects.toThrow(/People API/);
  });
});

describe('syncing', () => {
  const book = { labels, people: [ada, bob] };

  it('asks about new people by default, and brings notes and labels with them', () => {
    expect(applyGoogleBook(db, book)).toMatchObject({ seen: 2, added: 0, pending: 2 });
    const s = pendingSuggestions(db).find((x) => x.payload.firstName === 'Ada')!;
    expect(s).toMatchObject({ kind: 'contact_new', source: 'google-contacts' });
    const { personId } = acceptSuggestion(db, s.id)!;
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ id: personId, source: 'google-contacts' });
    // Dismissed people don't come back, and the next hour changes nothing.
    dismissSuggestion(db, pendingSuggestions(db)[0]!.id);
    expect(applyGoogleBook(db, book)).toMatchObject({ added: 0, filled: 0, pending: 0 });
  });

  it('fills in people you have, but asks when only the name matches', () => {
    const id = m.createPerson(db, { firstName: 'Ada', lastName: 'L', email: 'ada@x.com' });
    m.createPerson(db, { firstName: 'Cy', lastName: 'Young' });
    const cy = {
      resourceName: 'people/c3',
      names: [{ givenName: 'Cy', familyName: 'Young' }],
      phoneNumbers: [{ value: '5125550199' }],
    };
    expect(applyGoogleBook(db, { labels, people: [ada, cy] })).toMatchObject({
      filled: 1,
      pending: 1,
    });
    expect(live().find((p) => p.id === id)).toMatchObject({ lastName: 'L', city: 'Austin' });
    expect(pendingSuggestions(db)[0]!.payload.sameNameOnly).toBe(true);
    // A new number in Google arrives by itself.
    const more = { ...ada, phoneNumbers: [...ada.phoneNumbers!, { value: '+1 512 555 0111' }] };
    expect(applyGoogleBook(db, { labels, people: [more, cy] }).filled).toBe(1);
    expect(
      db
        .select()
        .from(contactMethods)
        .where(eq(contactMethods.personId, id))
        .all()
        .filter((c) => c.kind === 'phone'),
    ).toHaveLength(2);
  });

  it('can add everyone, only one label, or nobody new', () => {
    applyGoogleBook(db, book); // learns the labels
    expect(() => saveGoogleOptions(db, { label: 'contactGroups/nope' })).toThrow();
    saveGoogleOptions(db, { newPeople: 'add', label: 'contactGroups/f' });
    expect(applyGoogleBook(db, book)).toMatchObject({ seen: 1, added: 1, pending: 0 });
    saveGoogleOptions(db, { newPeople: 'ignore', label: null });
    expect(applyGoogleBook(db, book)).toMatchObject({ seen: 2, added: 0, pending: 0 });
    expect(live().map((p) => p.firstName)).toEqual(['Ada']);
    // Changing your mind works: leaving them out wasn't a "no" to each of them.
    saveGoogleOptions(db, { newPeople: 'add' });
    expect(applyGoogleBook(db, book).added).toBe(1);
  });

  it('never makes someone twice who is in Apple and Google Contacts both', () => {
    const { id: _id, ...card } = fromGooglePerson(ada)!;
    syncAppleContacts(db, [{ ...card, id: 'APPLE-1' }]);
    applyGoogleBook(db, { labels, people: [ada] });
    expect(pendingSuggestions(db)).toHaveLength(2);
    for (const s of pendingSuggestions(db)) acceptSuggestion(db, s.id);
    expect(live()).toHaveLength(1);
  });

  it('leaves nothing behind when it is disconnected while reading', async () => {
    saveGoogleClient(db, CLIENT, SECRET);
    saveRefreshToken(db, 'r', SECRET);
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('/token')) return Response.json({ access_token: 'a' });
      forgetGoogle(db);
      return Response.json({ connections: [ada], contactGroups: [] });
    });
    expect((await syncGoogle(db, SECRET)).ok).toBe(false);
    expect(googleState(db)).toMatchObject({ connected: false, last: null });
    expect(refreshToken(db, SECRET)).toBeNull();
    expect(pendingSuggestions(db)).toHaveLength(0);
  });

  it('stops and says so when Google ends the sign-in', async () => {
    saveGoogleClient(db, CLIENT, SECRET);
    saveRefreshToken(db, 'r', SECRET);
    google({ '/token': () => [400, { error: 'invalid_grant' }] });
    expect(await syncGoogle(db, SECRET)).toMatchObject({ ok: false });
    expect(googleState(db)).toMatchObject({ connected: true, expired: true });
    google({
      '/token': () => [200, { access_token: 'a' }],
      '/connections': () => [200, { connections: [ada] }],
      '/contactGroups': () => [200, {}],
    });
    saveRefreshToken(db, 'r2', SECRET);
    expect(await syncGoogle(db, SECRET)).toMatchObject({ ok: true, seen: 1, pending: 1 });
    expect(googleState(db).expired).toBe(false);
  });
});
