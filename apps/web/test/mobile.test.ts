import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createDb, openSqlite, upgradeOpen, type Database } from '@crm/db';
import { todayIn } from '@crm/core/shared';
import * as m from '../src/server/model/mutations';
import {
  deviceForHeader,
  listDevices,
  mobileSnapshot,
  once,
  pairDevice,
  renameDevice,
  revokeDevice,
} from '../src/server/model/mobile';
import { loadSampleWorkspace } from '../src/server/model/sample';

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
beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

describe('iPhone pairing', () => {
  it('accepts only the paired token, stores only its hash, and can be signed out', () => {
    const { device, token } = pairDevice(db, 'Will’s iPhone');
    expect(token).toMatch(/^crmd_/);
    expect(JSON.stringify(listDevices(db))).not.toContain(token);
    expect(deviceForHeader(db, `Bearer ${token}`)?.id).toBe(device.id);
    expect(deviceForHeader(db, `Bearer ${token}x`)).toBeNull();
    expect(deviceForHeader(db, `Bearer crmk_capturekey`)).toBeNull();
    expect(deviceForHeader(db, null)).toBeNull();
    renameDevice(db, device.id, 'Kitchen iPhone');
    expect(listDevices(db)[0]!.name).toBe('Kitchen iPhone');
    expect(listDevices(db)[0]!.lastSeenAt).not.toBeNull();
    expect(revokeDevice(db, device.id)).toBe(true);
    expect(deviceForHeader(db, `Bearer ${token}`)).toBeNull();
  });

  it('keeps two phones apart', () => {
    const a = pairDevice(db, 'A');
    const b = pairDevice(db, 'B');
    revokeDevice(db, a.device.id);
    expect(deviceForHeader(db, `Bearer ${a.token}`)).toBeNull();
    expect(deviceForHeader(db, `Bearer ${b.token}`)?.name).toBe('B');
  });
});

describe('offline writes', () => {
  it('runs a client id once, so a retried touch is not logged twice', () => {
    const id = m.createPerson(db, { firstName: 'Sarah', lastName: 'Lindqvist' });
    const log = () => m.logTouch(db, { personIds: [id], kind: 'call' });
    const first = once(db, 'phone-1', log);
    const again = once(db, 'phone-1', log);
    expect(again).toBe(first);
    const other = once(db, 'phone-2', log);
    expect(other).not.toBe(first);
    expect(once(db, '', log)).not.toBe(first);
  });
});

describe('snapshot', () => {
  it('has everyone with family, dates and last touch, and who is due', () => {
    const now = new Date();
    loadSampleWorkspace(db, now);
    const tom = m.createPerson(db, { firstName: 'Tom', lastName: 'Okafor' });
    m.updatePerson(db, tom, { cadenceDays: 14 });
    m.logTouch(db, {
      personIds: [tom],
      kind: 'meet',
      occurredAt: new Date(now.getTime() - 30 * 864e5),
    });
    m.addRelationship(db, tom, { kind: 'child', relatedName: 'Mia' });
    const sarah = m.createPerson(db, { firstName: 'Sarah', lastName: 'Kim' });
    m.addRelationship(db, sarah, { kind: 'partner', relatedPersonId: tom });
    m.logTouch(db, { personIds: [sarah], kind: 'text', body: 'Coffee next week' });

    const snap = mobileSnapshot(db, now, todayIn(undefined, now));
    expect(snap.version).toBe(1);
    const t = snap.people.find((p) => p.id === tom)!;
    expect(t.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'child', name: 'Mia' }),
        expect.objectContaining({ kind: 'partner', name: 'Sarah Kim', personId: sarah }),
      ]),
    );
    const s = snap.people.find((p) => p.id === sarah)!;
    expect(s.lastTouchKind).toBe('text');
    expect(s.lastTouchNote).toBe('Coffee next week');
    expect(snap.due.some((d) => d.id === tom)).toBe(true);
    expect(snap.people.length).toBeGreaterThan(10);
    // Sorted by name, so the phone can show it as is.
    const names = snap.people.map((p) => p.name);
    expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names);
  });
});

describe('the iPhone app’s copy of the snapshot', () => {
  it('has the same fields the server sends (apps/ios CRMKit fixture)', () => {
    const fixture = JSON.parse(
      readFileSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          '../../ios/Packages/CRMKit/Tests/CRMKitTests/Fixtures/snapshot.json',
        ),
        'utf8',
      ),
    );
    const now = new Date();
    loadSampleWorkspace(db, now);
    const snap = mobileSnapshot(db, now, todayIn(undefined, now));
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(snap)).toEqual(keys(fixture));
    expect(keys(snap.people[0]!)).toEqual(keys(fixture.people[0]));
    expect(keys(snap.reminders[0]!)).toEqual(keys(fixture.reminders[0]));
    expect(keys(snap.dates[0]!)).toEqual(keys(fixture.dates[0]));
  });
});
