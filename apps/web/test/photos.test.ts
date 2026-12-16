import { beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createDb, openSqlite, upgradeOpen, touches, type Database } from '@crm/db';
import * as m from '../src/server/model/mutations';
import {
  linkPhotosPerson,
  matchName,
  nameKey,
  photosForPerson,
  photosPeople,
  photosStatus,
  readThumb,
  resetPhotosLink,
  saveThumb,
  setPhotosMe,
  syncPhotos,
  thumbFile,
  wantedThumbs,
} from '../src/server/model/photos';
import { localCapturePreview, localCaptureSave } from '../src/server/model/local-capture';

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
  process.env.CRM_DATA_DIR = mkdtempSync(join(tmpdir(), 'crm-photos-'));
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const face = (id: string, name: string, photos = 3, extra = {}) => ({
  id,
  name,
  photos,
  first: '2020-05-01T10:00:00Z',
  last: '2026-11-03T10:00:00Z',
  lastAsset: `asset-${id}`,
  ...extra,
});

// A tiny "JPEG": the magic bytes are all saveThumb checks.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');

describe('Apple Photos faces', () => {
  it('normalises names', () => {
    expect(nameKey('  José   Núñez ')).toBe('jose nunez');
  });

  it('links unique full names by itself and only suggests first names', () => {
    const sarah = m.createPerson(db, { firstName: 'Sarah', lastName: 'Chen' });
    const tom = m.createPerson(db, { firstName: 'Tom', lastName: 'Ng' });
    m.createPerson(db, { firstName: 'Alex', lastName: 'One' });
    m.createPerson(db, { firstName: 'Alex', lastName: 'Two' });
    const r = syncPhotos(db, [
      face('P1', 'Sarah Chen', 40),
      face('P2', 'Tom'),
      face('P3', 'Alex'),
      face('P4', 'Stranger Person'),
      { id: '', name: 'bad row' },
    ]);
    expect(r.seen).toBe(4);
    expect(r.linked).toBe(1);
    const all = photosPeople(db);
    expect(all[0]!.name).toBe('Sarah Chen'); // most photos first
    expect(all.find((p) => p.id === 'P1')).toMatchObject({ personId: sarah, how: 'name' });
    expect(all.find((p) => p.id === 'P2')).toMatchObject({ personId: null, suggestId: tom });
    expect(all.find((p) => p.id === 'P3')).toMatchObject({ personId: null, suggestId: null });
    expect(photosStatus(db)).toMatchObject({ total: 4, linked: 1, toReview: 3 });
    expect(matchName('', [])).toEqual({ personId: null, suggestId: null });
  });

  it('keeps chosen links and "not anyone" across syncs, and resets', () => {
    const tom = m.createPerson(db, { firstName: 'Tom', lastName: 'Ng' });
    const sarah = m.createPerson(db, { firstName: 'Sarah', lastName: 'Chen' });
    syncPhotos(db, [face('P2', 'Tom'), face('P1', 'Sarah Chen')]);
    linkPhotosPerson(db, 'P2', tom);
    linkPhotosPerson(db, 'P1', null); // wrong match
    syncPhotos(db, [face('P2', 'Tom', 9), face('P1', 'Sarah Chen')]);
    expect(photosPeople(db).find((p) => p.id === 'P2')).toMatchObject({
      personId: tom,
      how: 'chosen',
      photos: 9,
    });
    expect(photosPeople(db).find((p) => p.id === 'P1')).toMatchObject({
      personId: null,
      leftOut: true,
    });
    expect(photosStatus(db).toReview).toBe(0);
    resetPhotosLink(db, 'P1');
    expect(photosPeople(db).find((p) => p.id === 'P1')!.personId).toBe(sarah);
    expect(() => linkPhotosPerson(db, 'nope', tom)).toThrow(m.InputError);
    expect(() => linkPhotosPerson(db, 'P1', 'per_missing')).toThrow(m.InputError);
  });

  it('shows counts, photos together and the last picture on the person', () => {
    const sarah = m.createPerson(db, { firstName: 'Sarah', lastName: 'Chen' });
    expect(photosForPerson(db, sarah)).toBeNull();
    syncPhotos(db, [
      face('ME', 'William Lee', 500),
      face('P1', 'Sarah Chen', 40, {
        together: { photos: 6, last: '2026-10-01T00:00:00Z', lastAsset: 'asset-both' },
      }),
    ]);
    setPhotosMe(db, 'ME');
    expect(photosStatus(db).me).toBe('ME');
    // The picture wanted is the newest one together.
    expect(wantedThumbs(db)).toEqual([{ id: 'P1', asset: 'asset-both' }]);
    expect(() => saveThumb(db, 'P1', 'asset-other', JPEG)).toThrow(m.InputError);
    expect(() => saveThumb(db, 'P1', 'asset-both', Buffer.from('nope').toString('base64'))).toThrow(
      m.InputError,
    );
    saveThumb(db, 'P1', 'asset-both', JPEG);
    expect(wantedThumbs(db)).toEqual([]);
    expect(readThumb(db, 'P1')?.[0]).toBe(0xff);
    expect(readThumb(db, 'ME')).toBeNull();
    expect(photosForPerson(db, sarah)).toEqual({
      photos: 40,
      first: '2020-05-01T10:00:00.000Z',
      last: '2026-11-03T10:00:00.000Z',
      together: { photos: 6, last: '2026-10-01T00:00:00.000Z' },
      thumb: 'P1',
    });
    // A face Photos no longer has takes its picture with it.
    syncPhotos(db, [face('ME', 'William Lee', 500)]);
    expect(existsSync(thumbFile('P1'))).toBe(false);
    expect(photosForPerson(db, sarah)).toBeNull();
  });

  it('turns ids into safe file names', () => {
    expect(thumbFile('../../etc/passwd')).toMatch(/photos\/[0-9a-f]{32}\.jpg$/);
  });
});

describe('Mac quick capture (⌥Space)', () => {
  it('previews and saves a touch with the matched person', () => {
    const sarah = m.createPerson(db, { firstName: 'Sarah', lastName: 'Chen' });
    const p = localCapturePreview(db, 'Coffee with Sarah, follow up in 2 weeks', '2026-12-16');
    expect(p).toMatchObject({ label: 'Met', kind: 'meet', ready: true });
    expect(p.names[0]!.pick?.id).toBe(sarah);
    expect(p.followUp?.dueOn).toBe('2026-12-30');
    const saved = localCaptureSave(
      db,
      'Coffee with Sarah, follow up in 2 weeks',
      undefined,
      '2026-12-16',
    );
    expect(saved.personIds).toEqual([sarah]);
    expect(saved.summary).toBe('Logged a meeting with Sarah Chen. Follow-up on 2026-12-30.');
    expect(saved.url).toBe(`/people/${sarah}`);
    expect(db.select().from(touches).all()).toHaveLength(1);
  });

  it('adds someone new, or uses the person picked in the panel', () => {
    const a = m.createPerson(db, { firstName: 'Jess', lastName: 'A' });
    const b = m.createPerson(db, { firstName: 'Jess', lastName: 'B' });
    const picked = localCaptureSave(db, 'Called Jess', [{ id: b }], '2026-12-16');
    expect(picked.personIds).toEqual([b]);
    expect(picked.summary).toBe('Logged a call with Jess B.');
    const added = localCaptureSave(
      db,
      'Met Priya Raman at the conference',
      undefined,
      '2026-12-16',
    );
    expect(added.created).toHaveLength(1);
    expect(added.summary).toContain('Added a new person.');
    expect(a).not.toBe(b);
  });

  it('refuses an empty line or one with nobody in it', () => {
    expect(() => localCaptureSave(db, '  ', undefined)).toThrow(m.InputError);
    expect(localCapturePreview(db, 'remember to buy milk').ready).toBe(false);
    expect(() => localCaptureSave(db, 'remember to buy milk', undefined)).toThrow(m.InputError);
    expect(() => localCaptureSave(db, 'Called Jess', 'nope')).toThrow(m.InputError);
  });
});
