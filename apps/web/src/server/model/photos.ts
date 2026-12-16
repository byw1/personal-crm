/**
 * Apple Photos faces, linked to people. The Mac app reads the names Photos
 * has put on faces (People & Pets), counts each one's photos and posts that
 * here (`/api/local/photos/sync`). This file matches those names to people,
 * keeps the links the owner chose, and answers "how many photos, and when
 * was the last one" for a person's page.
 *
 * Nothing here changes a person: it lives in `app_settings` (keys below) and
 * the small "last photo" pictures sit in `<data dir>/photos/`. Unlinking or
 * turning Photos off in the Mac app leaves people exactly as they were.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  and,
  dataDir,
  getSetting,
  inArray,
  isNull,
  people,
  setSetting,
  type Database,
} from '@crm/db';
import { fullName } from '@crm/core';
import { InputError } from './mutations';

const STATE_KEY = 'photos.state';
const LINKS_KEY = 'photos.links';
const ME_KEY = 'photos.me';
const THUMBS_KEY = 'photos.thumbs';

/** What the Mac app sends for each named person in Photos. */
export interface PhotosPersonIn {
  /** Photos' own id for the person (stable across syncs). */
  id: string;
  name: string;
  /** Photos with their face (not hidden, not in the trash). */
  photos: number;
  /** ISO instants of their first and last photo. */
  first?: string | null;
  last?: string | null;
  /** Photos' id for the newest photo, to fetch a small copy of it. */
  lastAsset?: string | null;
  /** Photos with both them and the owner ("me"), when the owner is known. */
  together?: { photos: number; last: string | null; lastAsset: string | null } | null;
}

export interface PhotosPerson extends PhotosPersonIn {
  /** The person this face is linked to, if any. */
  personId: string | null;
  /** How: a unique name match, or the owner chose. */
  how: 'name' | 'chosen' | null;
  /** A likely person (first name only, or one of a few) to confirm. */
  suggestId: string | null;
  /** The owner said this face isn't anyone in the CRM. */
  leftOut: boolean;
}

interface State {
  syncedAt: string | null;
  people: PhotosPersonIn[];
}

/** Photos id → person id, or null for "not anyone in the CRM". Set by the owner. */
type Links = Record<string, string | null>;
/** Photos id → the photo id whose small copy is saved. */
type Thumbs = Record<string, string>;

const clean = (s: unknown, max = 200) =>
  typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '';

const instant = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Lowercase, no accents, single spaces: "José  Núñez" → "jose nunez". */
export function nameKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' -]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Check and trim what the Mac app sent. Bad rows are dropped, not fatal. */
export function checkPhotosPeople(raw: unknown): PhotosPersonIn[] {
  if (!Array.isArray(raw)) throw new InputError('Send { people: [...] }.');
  const out: PhotosPersonIn[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 20_000)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const id = clean(o.id, 120);
    const name = clean(o.name);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const count = typeof o.photos === 'number' && o.photos >= 0 ? Math.floor(o.photos) : 0;
    const t = o.together as Record<string, unknown> | null | undefined;
    out.push({
      id,
      name,
      photos: count,
      first: instant(o.first),
      last: instant(o.last),
      lastAsset: clean(o.lastAsset, 120) || null,
      together:
        t && typeof t === 'object' && typeof t.photos === 'number' && t.photos > 0
          ? {
              photos: Math.floor(t.photos),
              last: instant(t.last),
              lastAsset: clean(t.lastAsset, 120) || null,
            }
          : null,
    });
  }
  return out;
}

interface Known {
  id: string;
  full: string[];
  first: string[];
}

function knownPeople(db: Database): Known[] {
  return db
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
    })
    .from(people)
    .where(isNull(people.deletedAt))
    .all()
    .map((p) => {
      const first = [p.firstName, p.nickname].filter(Boolean).map((s) => nameKey(s!));
      const full = [fullName(p)];
      if (p.nickname && p.lastName) full.push(`${p.nickname} ${p.lastName}`);
      return { id: p.id, full: full.map(nameKey), first };
    });
}

/**
 * Who a Photos name most likely is. A full name that fits exactly one person
 * links by itself; a first name alone, or a name that fits a few people,
 * only suggests.
 */
export function matchName(
  name: string,
  known: Known[],
): { personId: string | null; suggestId: string | null } {
  const key = nameKey(name);
  if (!key) return { personId: null, suggestId: null };
  const full = known.filter((k) => k.full.includes(key));
  if (full.length === 1) return { personId: full[0]!.id, suggestId: null };
  if (full.length > 1) return { personId: null, suggestId: full[0]!.id };
  if (!key.includes(' ')) {
    const first = known.filter((k) => k.first.includes(key));
    if (first.length === 1) return { personId: null, suggestId: first[0]!.id };
  }
  return { personId: null, suggestId: null };
}

/** Everyone Photos knows, with their links, most photographed first. */
export function photosPeople(db: Database): PhotosPerson[] {
  const state = getSetting<State>(db, STATE_KEY);
  if (!state) return [];
  const links = getSetting<Links>(db, LINKS_KEY) ?? {};
  const known = knownPeople(db);
  const alive = new Set(known.map((k) => k.id));
  return state.people
    .map((p): PhotosPerson => {
      if (p.id in links) {
        const chosen = links[p.id] ?? null;
        if (chosen === null || alive.has(chosen)) {
          return {
            ...p,
            personId: chosen,
            how: chosen ? 'chosen' : null,
            suggestId: null,
            leftOut: chosen === null,
          };
        }
      }
      const m = matchName(p.name, known);
      return {
        ...p,
        personId: m.personId,
        how: m.personId ? 'name' : null,
        suggestId: m.suggestId,
        leftOut: false,
      };
    })
    .sort((a, b) => b.photos - a.photos || a.name.localeCompare(b.name));
}

export interface PhotosStatus {
  syncedAt: string | null;
  /** The owner's own face in Photos, for "photos together". */
  me: string | null;
  total: number;
  linked: number;
  toReview: number;
}

export function photosStatus(db: Database): PhotosStatus {
  const state = getSetting<State>(db, STATE_KEY);
  const all = photosPeople(db);
  const me = getSetting<string>(db, ME_KEY) ?? null;
  return {
    syncedAt: state?.syncedAt ?? null,
    me,
    total: all.length,
    linked: all.filter((p) => p.personId).length,
    toReview: all.filter((p) => !p.personId && !p.leftOut && p.id !== me).length,
  };
}

/** The small pictures the CRM still wants: linked people whose newest photo changed. */
export function wantedThumbs(db: Database): { id: string; asset: string }[] {
  const thumbs = getSetting<Thumbs>(db, THUMBS_KEY) ?? {};
  const out: { id: string; asset: string }[] = [];
  for (const p of photosPeople(db)) {
    if (!p.personId) continue;
    const asset = p.together?.lastAsset ?? p.lastAsset;
    if (asset && thumbs[p.id] !== asset) out.push({ id: p.id, asset });
  }
  return out;
}

/** Save what the Mac app read from Photos. Replaces the last sync. */
export function syncPhotos(db: Database, raw: unknown, now = new Date()) {
  const list = checkPhotosPeople(raw);
  setSetting(db, STATE_KEY, { syncedAt: now.toISOString(), people: list } satisfies State);
  // Pictures of people Photos no longer has go too.
  const thumbs = getSetting<Thumbs>(db, THUMBS_KEY) ?? {};
  const ids = new Set(list.map((p) => p.id));
  let changed = false;
  for (const id of Object.keys(thumbs)) {
    if (!ids.has(id)) {
      removeThumbFile(id);
      delete thumbs[id];
      changed = true;
    }
  }
  if (changed) setSetting(db, THUMBS_KEY, thumbs);
  const status = photosStatus(db);
  return {
    seen: list.length,
    linked: status.linked,
    toReview: status.toReview,
    wantThumbs: wantedThumbs(db),
  };
}

/** Link a Photos face to a person, or `null` for "not anyone here". */
export function linkPhotosPerson(db: Database, photosId: string, personId: string | null) {
  const state = getSetting<State>(db, STATE_KEY);
  if (!state?.people.some((p) => p.id === photosId)) {
    throw new InputError('That face isn’t in Photos any more. Sync again from the Mac app.');
  }
  if (personId) {
    const p = db
      .select({ id: people.id })
      .from(people)
      .where(and(inArray(people.id, [personId]), isNull(people.deletedAt)))
      .get();
    if (!p) throw new InputError('That person isn’t here any more.');
  }
  const links = getSetting<Links>(db, LINKS_KEY) ?? {};
  links[photosId] = personId;
  setSetting(db, LINKS_KEY, links);
}

/** Back to matching by name. */
export function resetPhotosLink(db: Database, photosId: string) {
  const links = getSetting<Links>(db, LINKS_KEY) ?? {};
  delete links[photosId];
  setSetting(db, LINKS_KEY, links);
}

/** Which face in Photos is the owner, for "photos together". `null` clears it. */
export function setPhotosMe(db: Database, photosId: string | null) {
  setSetting(db, ME_KEY, photosId ?? undefined);
  if (photosId) {
    // The owner isn't someone to keep in touch with.
    const links = getSetting<Links>(db, LINKS_KEY) ?? {};
    if (!(photosId in links)) {
      links[photosId] = null;
      setSetting(db, LINKS_KEY, links);
    }
  }
}

export interface PersonPhotos {
  photos: number;
  first: string | null;
  last: string | null;
  together: { photos: number; last: string | null } | null;
  /** Photos id whose small picture is saved, for `/api/photos/thumb?id=`. */
  thumb: string | null;
}

/** For a person's page. Null when no face in Photos is linked to them. */
export function photosForPerson(db: Database, personId: string): PersonPhotos | null {
  const mine = photosPeople(db).filter((p) => p.personId === personId);
  if (mine.length === 0) return null;
  const thumbs = getSetting<Thumbs>(db, THUMBS_KEY) ?? {};
  const max = (vals: (string | null | undefined)[]) =>
    vals
      .filter((v): v is string => !!v)
      .sort()
      .at(-1) ?? null;
  const min = (vals: (string | null | undefined)[]) =>
    vals.filter((v): v is string => !!v).sort()[0] ?? null;
  const together = mine.filter((p) => p.together);
  // The picture: the newest one together, else the newest one of them.
  const byLast = [...mine].sort((a, b) =>
    (b.together?.last ?? b.last ?? '').localeCompare(a.together?.last ?? a.last ?? ''),
  );
  const withThumb = byLast.find((p) => thumbs[p.id] && existsSync(thumbFile(p.id)));
  return {
    photos: mine.reduce((n, p) => n + p.photos, 0),
    first: min(mine.map((p) => p.first)),
    last: max(mine.map((p) => p.last)),
    together: together.length
      ? {
          photos: together.reduce((n, p) => n + (p.together?.photos ?? 0), 0),
          last: max(together.map((p) => p.together?.last)),
        }
      : null,
    thumb: withThumb?.id ?? null,
  };
}

// ─── Small pictures ──────────────────────────────────────────────────────────

const MAX_THUMB = 2 * 1024 * 1024;

function thumbDir(): string {
  return join(dataDir(), 'photos');
}

/** File names come from a hash, so an id can never reach outside the folder. */
export function thumbFile(photosId: string): string {
  const name = createHash('sha256').update(photosId).digest('hex').slice(0, 32);
  return join(thumbDir(), `${name}.jpg`);
}

function removeThumbFile(photosId: string) {
  rmSync(thumbFile(photosId), { force: true });
}

/** Save the small copy of someone's newest photo (a JPEG the Mac app made). */
export function saveThumb(db: Database, photosId: string, asset: string, jpegBase64: string) {
  const want = wantedThumbs(db).find((w) => w.id === photosId);
  if (!want || want.asset !== asset) throw new InputError('That picture isn’t needed.');
  const bytes = Buffer.from(jpegBase64, 'base64');
  if (bytes.length < 4 || bytes.length > MAX_THUMB) throw new InputError('Send a JPEG under 2 MB.');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new InputError('Send a JPEG.');
  mkdirSync(thumbDir(), { recursive: true, mode: 0o700 });
  writeFileSync(thumbFile(photosId), bytes, { mode: 0o600 });
  const thumbs = getSetting<Thumbs>(db, THUMBS_KEY) ?? {};
  thumbs[photosId] = asset;
  setSetting(db, THUMBS_KEY, thumbs);
}

/** The saved picture for a linked face, or null. */
export function readThumb(db: Database, photosId: string): Buffer | null {
  const thumbs = getSetting<Thumbs>(db, THUMBS_KEY) ?? {};
  if (!thumbs[photosId]) return null;
  const linked = photosPeople(db).some((p) => p.id === photosId && p.personId);
  if (!linked) return null;
  try {
    return readFileSync(thumbFile(photosId));
  } catch {
    return null;
  }
}
