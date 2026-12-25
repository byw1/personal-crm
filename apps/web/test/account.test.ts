import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  apiKeys,
  createDb,
  createSavedCodes,
  createShortCode,
  eq,
  getSetting,
  notifications,
  openSqlite,
  redeemRecoveryCode,
  savedCodesStatus,
  securityEvents,
  setSetting,
  upgradeOpen,
  users,
  type Database,
} from '@crm/db';

vi.mock('server-only', () => ({}));
let db: Database;
vi.mock('@crm/db', async (original) => ({
  ...(await original<typeof import('@crm/db')>()),
  getDb: () => db,
}));

const keys = await import('../src/server/platform/keys');
const { authenticate } = await import('../src/server/platform/http');
const log = await import('../src/server/model/security-log');
const { rememberDevice, forgetDevices } = await import('../src/server/model/known-devices');
const { keyExpiryAlerts, newDeviceAlert } = await import('../src/server/notify/security');
const { loadNotifySettings } = await import('../src/server/notify/settings');
const { apiKeyLimiter } = await import('../src/server/rate-limit');

const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));
const DAY = 86_400_000;
let me: string;

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
  me = db
    .insert(users)
    .values({ email: 'me@example.com', passwordHash: 'x', role: 'owner' })
    .returning({ id: users.id })
    .get().id;
});

describe('recovery codes', () => {
  it('work once, typed any way, and only their hash is kept', () => {
    const codes = createSavedCodes(db, me);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    const raw = JSON.stringify(db.$client.prepare('select * from recovery_codes').all());
    expect(raw).not.toContain(codes[0]);
    const typed = codes[0]!.toLowerCase().replaceAll('-', ' ');
    expect(redeemRecoveryCode(db, typed)).toEqual({ userId: me, kind: 'saved' });
    expect(redeemRecoveryCode(db, typed)).toBeNull();
    expect(savedCodesStatus(db, me).left).toBe(9);
  });

  it('new ones replace the old, and rubbish is refused', () => {
    const [old] = createSavedCodes(db, me);
    createSavedCodes(db, me);
    expect(redeemRecoveryCode(db, old!)).toBeNull();
    for (const bad of ['', '----', 'AAAA-AAAA-AAAA', "' or 1=1 --"]) {
      expect(redeemRecoveryCode(db, bad)).toBeNull();
    }
  });

  it('short ones stop after 15 minutes', () => {
    const at = new Date('2026-12-26T10:00:00Z');
    const code = createShortCode(db, me, 'machine', at);
    expect(redeemRecoveryCode(db, code, new Date(at.getTime() + 15 * 60_000))).toBeNull();
    expect(redeemRecoveryCode(db, code, new Date(at.getTime() + 14 * 60_000))).toMatchObject({
      kind: 'machine',
    });
  });
});

describe('API key expiry', () => {
  const req = (key: string) =>
    new Request('http://crm.test/api/v1/me', {
      headers: { authorization: `Bearer ${key}`, 'x-forwarded-for': '100.1.2.3' },
    });

  it('lasts 90 days unless told otherwise, and Renew starts it again', () => {
    const now = new Date();
    const { id, key } = keys.createApiKey(db, { name: 'Claude' }, now);
    const h = new Headers({ authorization: `Bearer ${key}` });
    const row = () => db.select().from(apiKeys).where(eq(apiKeys.id, id)).get()!;
    expect(row().expiresAt!.getTime()).toBe(now.getTime() + 90 * DAY);
    expect(keys.verifyApiKey(db, h)).not.toBeNull();

    db.update(apiKeys)
      .set({ expiresAt: new Date(now.getTime() - 1) })
      .run();
    expect(keys.verifyApiKey(db, h)).toBeNull();
    keys.renewApiKey(db, id, now);
    expect(keys.verifyApiKey(db, h)).toMatchObject({ name: 'Claude' });

    keys.revokeApiKey(db, id);
    expect(() => keys.renewApiKey(db, id)).toThrow(/revoked/);
  });

  it('keys from before this version, and “never” ones, carry on', () => {
    const { key } = keys.createApiKey(db, { name: 'Old', expiresInDays: null });
    expect(keys.verifyApiKey(db, new Headers({ 'x-api-key': key }))).not.toBeNull();
    expect(() => keys.createApiKey(db, { name: 'x', expiresInDays: 0 })).toThrow();
  });

  it('an expired key says so, is logged, and doesn’t lock out the others', async () => {
    const { key: good } = keys.createApiKey(db, { name: 'Good' });
    const { id, key: old } = keys.createApiKey(db, { name: 'Old' });
    db.update(apiKeys)
      .set({ expiresAt: new Date(0) })
      .where(eq(apiKeys.id, id))
      .run();
    for (let i = 0; i < 60; i++) {
      const res = authenticate(req(old));
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.response.status).toBe(401);
    }
    const last = authenticate(req(old));
    if (!last.ok) expect(await last.response.text()).toMatch(/expired/);
    expect(apiKeyLimiter.retryAfter('100.1.2.3')).toBe(0);
    expect(authenticate(req(good)).ok).toBe(true);

    const { events } = log.listSecurity(db, { group: 'keys' });
    expect(events.map((e) => [e.kind, e.detail, e.address])).toEqual(
      expect.arrayContaining([
        ['key_refused', 'Old (expired)', '100.1.2.3'],
        ['key_used', 'Good', '100.1.2.3'],
      ]),
    );
    expect(events.find((e) => e.kind === 'key_refused')!.count).toBe(61);
  });

  it('warns a week ahead and again when it stops, once each', () => {
    const now = new Date('2026-12-26T10:00:00Z');
    keys.createApiKey(db, { name: 'Zapier', expiresInDays: 30 }, now);
    const s = loadNotifySettings(db);
    const at = (d: number) => keyExpiryAlerts(db, s, new Date(now.getTime() + d * DAY));
    expect([at(1), at(24), at(25), at(30.5), at(31)]).toEqual([0, 1, 0, 1, 0]);
    const titles = db.select().from(notifications).all();
    expect(titles.map((n) => n.title)).toEqual([
      'The key “Zapier” expires in 6 days',
      'The key “Zapier” has expired',
    ]);
  });
});

describe('security log', () => {
  const from = { address: '100.1.2.3', userAgent: 'curl/8' };

  it('keeps steady key use to a row a day, and counts wrong passwords together', () => {
    const t = new Date('2026-12-26T10:00:00Z').getTime();
    for (let i = 0; i < 100; i++) {
      log.logSecurity(db, { kind: 'key_used', keyId: 'k1', ...from }, new Date(t + i * 1000));
      log.logSecurity(db, { kind: 'sign_in_failed', ...from }, new Date(t + i * 1000));
    }
    log.logSecurity(db, { kind: 'key_used', keyId: 'k2', ...from }, new Date(t));
    log.logSecurity(db, { kind: 'key_used', keyId: 'k1', ...from }, new Date(t + 25 * 3_600_000));
    const rows = db.select().from(securityEvents).all();
    expect(rows.filter((r) => r.kind === 'key_used')).toHaveLength(3);
    expect(rows.filter((r) => r.kind === 'sign_in_failed').map((r) => r.count)).toEqual([100]);
  });

  it('asks about a new device everywhere but on that device', () => {
    const id = log.logSecurity(db, { kind: 'signed_in', sessionId: 's-new', needsReview: true });
    expect(log.signInsToReview(db, 's-new')).toEqual([]);
    expect(log.reviewSignIn(db, id, 's-new')).toBeNull();
    expect(log.signInsToReview(db, 's-mine')).toHaveLength(1);
    expect(log.reviewSignIn(db, id, 's-mine')).toMatchObject({ sessionId: 's-new' });
    expect(log.signInsToReview(db, 's-mine')).toEqual([]);
  });

  it('knows a browser it has seen, until you say it wasn’t you', () => {
    const d = { id: 'd1', userId: me, userAgent: 'x' };
    expect(rememberDevice(db, d)).toBe(true);
    expect(rememberDevice(db, d)).toBe(false);
    forgetDevices(db, me, null);
    expect(rememberDevice(db, d)).toBe(true);
  });

  it('alerts through quiet hours, by email too when that’s on', () => {
    const night = new Date('2026-12-26T03:00:00Z');
    setSetting(db, 'notifications', {
      ...loadNotifySettings(db),
      timeZone: 'UTC',
      quiet: { enabled: true, start: '22:00', end: '07:00' },
      channels: { push: true, mac: true, email: true },
    });
    expect(getSetting(db, 'notifications')).toBeTruthy();
    newDeviceAlert(db, { userAgent: null, address: '100.1.2.3', method: 'password' }, night);
    const n = db.select().from(notifications).get()!;
    expect(n).toMatchObject({ kind: 'security', deliverAfter: night });
    expect(n.body).toContain('100.1.2.3');
    const jobs = db.$client.prepare('select kind from jobs').all();
    expect(jobs).toEqual([{ kind: 'notify:email' }]);
  });
});
