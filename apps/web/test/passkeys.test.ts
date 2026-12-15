import { describe, it, expect, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createDb, eq, openSqlite, sessions, upgradeOpen, users, type Database } from '@crm/db';
import * as pk from '../src/server/model/passkeys';
import * as s from '../src/server/model/sessions';

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);

let db: Database;
let userId: string;
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
  userId = db
    .insert(users)
    .values({ email: 'w@x.io', passwordHash: 'x', role: 'owner' })
    .returning({ id: users.id })
    .get()!.id;
});

const ch = (challenge: string, purpose: 'login' | 'register' = 'login') => ({
  challenge,
  purpose,
  userId: purpose === 'register' ? userId : null,
  rpId: 'mini.ts.net',
  origin: 'https://mini.ts.net',
});

describe('challenges', () => {
  it('can be used once, for their purpose, before they expire', () => {
    const now = new Date('2026-12-15T00:00:00Z');
    pk.saveChallenge(db, ch('a'), now);
    expect(pk.takeChallenge(db, 'a', 'register', now)).toBeNull(); // wrong purpose burns it
    expect(pk.takeChallenge(db, 'a', 'login', now)).toBeNull();

    pk.saveChallenge(db, ch('b'), now);
    expect(pk.takeChallenge(db, 'b', 'login', now)?.rpId).toBe('mini.ts.net');
    expect(pk.takeChallenge(db, 'b', 'login', now)).toBeNull(); // no replay

    pk.saveChallenge(db, ch('c'), now);
    const late = new Date(now.getTime() + pk.CHALLENGE_TTL_MS + 1);
    expect(pk.takeChallenge(db, 'c', 'login', late)).toBeNull();
  });

  it('sweeps expired ones when a new one is made', () => {
    const now = new Date('2026-12-15T00:00:00Z');
    pk.saveChallenge(db, ch('old'), now);
    pk.saveChallenge(db, ch('new'), new Date(now.getTime() + pk.CHALLENGE_TTL_MS + 1));
    expect(pk.takeChallenge(db, 'old', 'login', now)).toBeNull();
  });
});

describe('passkeys', () => {
  const add = (credentialId: string, rpId = 'mini.ts.net') =>
    pk.addPasskey(db, {
      userId,
      credentialId,
      publicKey: 'pk',
      rpId,
      name: 'iPhone',
      transports: ['internal'],
    });

  it('stores, finds, lists by address, renames and removes', () => {
    const a = add('cred-a');
    add('cred-b', 'localhost');
    expect(pk.findPasskey(db, 'cred-a')?.transports).toEqual(['internal']);
    expect(pk.listPasskeys(db, userId)).toHaveLength(2);
    expect(pk.listPasskeys(db, userId, 'localhost').map((k) => k.credentialId)).toEqual(['cred-b']);

    pk.markPasskeyUsed(db, a, { counter: 5, backedUp: true });
    expect(pk.findPasskey(db, 'cred-a')).toMatchObject({ counter: 5, backedUp: true });
    expect(pk.findPasskey(db, 'cred-a')?.lastUsedAt).toBeInstanceOf(Date);

    expect(pk.renamePasskey(db, userId, a, '  ')).toBe(false);
    expect(pk.renamePasskey(db, 'usr_other', a, 'Nope')).toBe(false);
    expect(pk.renamePasskey(db, userId, a, ' Work Mac ')).toBe(true);
    expect(pk.findPasskey(db, 'cred-a')?.name).toBe('Work Mac');

    expect(pk.deletePasskey(db, 'usr_other', a)).toBe(false);
    expect(pk.deletePasskey(db, userId, a)).toBe(true);
    expect(pk.findPasskey(db, 'cred-a')).toBeNull();
  });

  it('keeps credential ids unique', () => {
    add('dup');
    expect(() => add('dup')).toThrow();
  });
});

describe('remembered devices', () => {
  const insert = (id: string, remember: boolean, lastSeenAt: Date) =>
    db
      .insert(sessions)
      .values({
        id,
        userId,
        remember,
        lastSeenAt,
        expiresAt: s.sessionExpiry(remember, lastSeenAt),
      })
      .run();
  const row = (id: string) => db.select().from(sessions).where(eq(sessions.id, id)).get()!;

  it('lasts 90 days, or a day when not remembered', () => {
    const now = new Date('2026-12-15T00:00:00Z');
    expect(s.sessionExpiry(true, now).toISOString()).toBe('2027-03-15T00:00:00.000Z');
    expect(s.sessionExpiry(false, now).toISOString()).toBe('2026-12-16T00:00:00.000Z');
  });

  it('slides a remembered device forward with use, at most hourly', () => {
    const t0 = new Date('2026-12-15T00:00:00Z');
    insert('r', true, t0);
    insert('t', false, t0);
    expect(
      s.touchSession(
        db,
        { id: 'r', lastSeenAt: t0, remember: true },
        new Date(t0.getTime() + 60_000),
      ),
    ).toBe(false);

    const later = new Date('2027-02-01T00:00:00Z');
    expect(s.touchSession(db, { id: 'r', lastSeenAt: t0, remember: true }, later)).toBe(true);
    expect(row('r').expiresAt.toISOString()).toBe('2027-05-02T00:00:00.000Z');

    s.touchSession(
      db,
      { id: 't', lastSeenAt: t0, remember: false },
      new Date('2026-12-15T05:00:00Z'),
    );
    expect(row('t').expiresAt.toISOString()).toBe('2026-12-16T00:00:00.000Z');
  });

  it('lists live devices and signs them out', () => {
    const now = new Date();
    insert('a', true, now);
    insert('b', true, new Date(now.getTime() - 1000));
    insert('gone', false, new Date(now.getTime() - 3 * 24 * 3600 * 1000));
    expect(s.listSessions(db, userId).map((d) => d.id)).toEqual(['a', 'b']);
    expect(s.revokeSession(db, 'usr_other', 'a')).toBe(false);
    expect(s.revokeOtherSessions(db, userId, 'a')).toBe(2);
    expect(s.listSessions(db, userId).map((d) => d.id)).toEqual(['a']);
  });
});
