/**
 * The iPhone app's side of the server: paired devices and the data it keeps
 * on the phone.
 *
 * A phone pairs once by scanning a QR code on Settings → iPhone. That code
 * carries the server address and a device token; the server keeps only the
 * token's hash (in `app_settings`, no migration), so a stolen backup can't be
 * used to sign in, and each phone can be signed out on its own.
 *
 * The phone works offline: it downloads a snapshot of everyone (names,
 * family, dates, last touch, who's due) and answers Siri and its widgets from
 * that copy. Writes it made offline are sent later with a client id, so a
 * retry never logs the same call twice.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  and,
  circles,
  companies,
  contactMethods,
  desc,
  eq,
  getSetting,
  importantDates,
  isNull,
  notes,
  people,
  positions,
  relationships,
  setSetting,
  talkingPoints,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import {
  effectiveCadence,
  fullName,
  inverseRelationship,
  nextOccurrence,
  touchHealth,
  type RelationshipKind,
  type TouchHealth,
} from '@crm/core/shared';
import { duePeople, dueReminders, upcomingDates } from './today';

// ─── Devices ─────────────────────────────────────────────────────────────────

export const DEVICES_SETTING = 'mobile.devices';
const PROCESSED_SETTING = 'mobile.processed';
/** How many recent client ids to remember for de-duplicating retries. */
const PROCESSED_KEEP = 2000;
const TOKEN_PREFIX = 'crmd_';

export interface DeviceRecord {
  id: string;
  name: string;
  hash: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export type Device = Omit<DeviceRecord, 'hash'>;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function readDevices(db: Database): DeviceRecord[] {
  const list = getSetting<DeviceRecord[]>(db, DEVICES_SETTING);
  return Array.isArray(list) ? list : [];
}

/** Make a token for a new phone. The token is shown once, in the QR code. */
export function pairDevice(
  db: Database,
  name: string,
  now = new Date(),
): { device: Device; token: string } {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  const record: DeviceRecord = {
    id: `dev_${randomBytes(8).toString('hex')}`,
    name: name.trim().slice(0, 60) || 'iPhone',
    hash: hash(token),
    createdAt: now.toISOString(),
    lastSeenAt: null,
  };
  setSetting(db, DEVICES_SETTING, [...readDevices(db), record]);
  const { hash: _h, ...device } = record;
  return { device, token };
}

export function listDevices(db: Database): Device[] {
  return readDevices(db).map(({ hash: _h, ...d }) => d);
}

export function revokeDevice(db: Database, id: string): boolean {
  const list = readDevices(db);
  const next = list.filter((d) => d.id !== id);
  setSetting(db, DEVICES_SETTING, next);
  return next.length !== list.length;
}

/** Rename the phone (the app sends its own name once it has paired). */
export function renameDevice(db: Database, id: string, name: string): void {
  const clean = name.trim().slice(0, 60);
  if (!clean) return;
  setSetting(
    db,
    DEVICES_SETTING,
    readDevices(db).map((d) => (d.id === id ? { ...d, name: clean } : d)),
  );
}

/** The device an `Authorization: Bearer crmd_…` header belongs to, or null. */
export function deviceForHeader(
  db: Database,
  header: string | null,
  now = new Date(),
): Device | null {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !token.startsWith(TOKEN_PREFIX)) return null;
  const want = Buffer.from(hash(token));
  const list = readDevices(db);
  const hit = list.find((d) => {
    const have = Buffer.from(d.hash);
    return have.length === want.length && timingSafeEqual(have, want);
  });
  if (!hit) return null;
  // Note when it was last seen, at most once a minute (it's a settings write).
  const last = hit.lastSeenAt ? Date.parse(hit.lastSeenAt) : 0;
  if (now.getTime() - last > 60_000) {
    hit.lastSeenAt = now.toISOString();
    setSetting(db, DEVICES_SETTING, list);
  }
  const { hash: _h, ...device } = hit;
  return device;
}

// ─── Offline writes: run each client id once ─────────────────────────────────

/**
 * Run `fn` unless this client id already ran; returns the first run's result
 * either way. The phone retries queued writes until it gets an answer, so
 * this is what keeps a flaky connection from logging a call twice.
 */
export function once<T>(db: Database, clientId: string | undefined | null, fn: () => T): T {
  const id = (clientId ?? '').trim().slice(0, 80);
  if (!id) return fn();
  const seen = getSetting<Record<string, unknown>>(db, PROCESSED_SETTING) ?? {};
  if (id in seen) return seen[id] as T;
  const result = fn();
  const entries = Object.entries(seen);
  entries.push([id, result ?? null]);
  setSetting(db, PROCESSED_SETTING, Object.fromEntries(entries.slice(-PROCESSED_KEEP)));
  return result;
}

// ─── The snapshot the phone keeps ────────────────────────────────────────────

export interface MobileRelation {
  /** What they are to this person: "child", "partner"… */
  kind: RelationshipKind;
  label: string | null;
  name: string;
  personId: string | null;
}

export interface MobileDate {
  kind: 'birthday' | 'anniversary' | 'other';
  label: string | null;
  month: number;
  day: number;
  year: number | null;
  daysAway: number;
}

export interface MobilePerson {
  id: string;
  name: string;
  firstName: string;
  lastName: string | null;
  nickname: string | null;
  summary: string | null;
  company: string | null;
  title: string | null;
  city: string | null;
  circle: { name: string; color: string } | null;
  starred: boolean;
  cadenceDays: number | null;
  lastTouchAt: string | null;
  lastTouchKind: string | null;
  lastTouchNote: string | null;
  health: TouchHealth;
  dueInDays: number | null;
  snoozedUntil: string | null;
  phone: string | null;
  email: string | null;
  howWeMet: string | null;
  relations: MobileRelation[];
  dates: MobileDate[];
  talkingPoints: { id: string; body: string }[];
  pinnedNote: string | null;
}

export interface MobileSnapshot {
  version: 1;
  generatedAt: string;
  today: string;
  /** Due people, most overdue first (ids into `people`). */
  due: { id: string; dueInDays: number }[];
  /** Nearly due, for "coming up". */
  soon: { id: string; dueInDays: number }[];
  reminders: {
    id: string;
    title: string;
    dueOn: string;
    lateBy: number;
    personId: string | null;
    personName: string | null;
  }[];
  dates: { personId: string; name: string; kind: string; label: string | null; daysAway: number }[];
  people: MobilePerson[];
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const short = (s: string | null | undefined, n = 280) =>
  s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : null;

/**
 * Everything the phone needs to work offline, in one read. A few queries
 * over whole tables rather than one per person, so 5,000 people stay quick.
 */
export function mobileSnapshot(db: Database, now: Date, today: string): MobileSnapshot {
  const rows = db
    .select({ p: people, c: circles })
    .from(people)
    .leftJoin(circles, eq(circles.id, people.circleId))
    .where(and(isNull(people.deletedAt), isNull(people.archivedAt)))
    .all();
  const live = new Set(rows.map((r) => r.p.id));
  const names = new Map(rows.map((r) => [r.p.id, fullName(r.p)]));

  const group = <T>(list: { key: string; v: T }[]) => {
    const map = new Map<string, T[]>();
    for (const { key, v } of list) {
      if (!live.has(key)) continue;
      const arr = map.get(key) ?? [];
      arr.push(v);
      map.set(key, arr);
    }
    return map;
  };

  // Current job: open positions first, newest start first.
  const jobs = new Map<string, { company: string; title: string | null }>();
  for (const r of db
    .select({ personId: positions.personId, title: positions.title, company: companies.name })
    .from(positions)
    .innerJoin(companies, eq(companies.id, positions.companyId))
    .where(isNull(positions.endedOn))
    .orderBy(desc(positions.startedOn), desc(positions.createdAt))
    .all()) {
    if (!jobs.has(r.personId)) jobs.set(r.personId, { company: r.company, title: r.title });
  }

  // First phone and email, primary first.
  const phone = new Map<string, string>();
  const email = new Map<string, string>();
  for (const r of db
    .select({
      personId: contactMethods.personId,
      kind: contactMethods.kind,
      value: contactMethods.value,
    })
    .from(contactMethods)
    .orderBy(desc(contactMethods.isPrimary), contactMethods.sort, contactMethods.createdAt)
    .all()) {
    if (r.kind === 'phone' && !phone.has(r.personId)) phone.set(r.personId, r.value);
    if (r.kind === 'email' && !email.has(r.personId)) email.set(r.personId, r.value);
  }

  // Relationships, read from both sides.
  const relList: { key: string; v: MobileRelation }[] = [];
  for (const r of db.select().from(relationships).all()) {
    relList.push({
      key: r.personId,
      v: {
        kind: r.kind as RelationshipKind,
        label: r.label,
        name: r.relatedPersonId
          ? (names.get(r.relatedPersonId) ?? r.relatedName ?? '')
          : (r.relatedName ?? ''),
        personId: r.relatedPersonId && live.has(r.relatedPersonId) ? r.relatedPersonId : null,
      },
    });
    if (r.relatedPersonId) {
      relList.push({
        key: r.relatedPersonId,
        v: {
          kind: inverseRelationship(r.kind as RelationshipKind),
          label: r.label,
          name: names.get(r.personId) ?? '',
          personId: live.has(r.personId) ? r.personId : null,
        },
      });
    }
  }
  const rels = group(relList.filter((r) => r.v.name));

  const dates = group(
    db
      .select()
      .from(importantDates)
      .all()
      .map((d) => ({
        key: d.personId,
        v: {
          kind: d.kind as MobileDate['kind'],
          label: d.label,
          month: d.month,
          day: d.day,
          year: d.year,
          daysAway: nextOccurrence(d.month, d.day, today).daysAway,
        },
      })),
  );

  const points = group(
    db
      .select()
      .from(talkingPoints)
      .where(isNull(talkingPoints.doneAt))
      .orderBy(talkingPoints.createdAt)
      .all()
      .map((t) => ({ key: t.personId, v: { id: t.id, body: t.body } })),
  );

  const pinned = new Map<string, string>();
  for (const n of db
    .select({ personId: notes.personId, body: notes.body, pinnedAt: notes.pinnedAt })
    .from(notes)
    .where(isNull(notes.deletedAt))
    .orderBy(desc(notes.pinnedAt))
    .all()) {
    if (n.personId && n.pinnedAt && !pinned.has(n.personId)) pinned.set(n.personId, n.body);
  }

  // The latest touch per person (kind and note), newest first.
  const lastTouch = new Map<string, { kind: string; body: string | null }>();
  for (const r of db
    .select({ personId: touchPeople.personId, kind: touches.kind, body: touches.body })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .where(isNull(touches.deletedAt))
    .orderBy(desc(touches.occurredAt))
    .all()) {
    if (!lastTouch.has(r.personId)) lastTouch.set(r.personId, { kind: r.kind, body: r.body });
  }

  const list: MobilePerson[] = rows.map(({ p, c }) => {
    const cadence = effectiveCadence(p.cadenceDays, c?.cadenceDays);
    const h = touchHealth(p.lastTouchAt ?? p.createdAt, cadence, now, p.snoozedUntil);
    const job = jobs.get(p.id);
    const lt = lastTouch.get(p.id);
    return {
      id: p.id,
      name: fullName(p),
      firstName: p.firstName,
      lastName: p.lastName,
      nickname: p.nickname,
      summary: short(p.summary),
      company: job?.company ?? null,
      title: job?.title ?? null,
      city: p.city,
      circle: c ? { name: c.name, color: c.color } : null,
      starred: p.starred,
      cadenceDays: cadence ?? null,
      lastTouchAt: iso(p.lastTouchAt),
      lastTouchKind: p.lastTouchAt ? (lt?.kind ?? null) : null,
      lastTouchNote: p.lastTouchAt ? short(lt?.body ?? null, 200) : null,
      health: h.health,
      dueInDays: cadence ? (h.dueInDays ?? null) : null,
      snoozedUntil: iso(p.snoozedUntil),
      phone: phone.get(p.id) ?? null,
      email: email.get(p.id) ?? null,
      howWeMet: short(p.howWeMet),
      relations: rels.get(p.id) ?? [],
      dates: (dates.get(p.id) ?? []).sort((a, b) => a.daysAway - b.daysAway),
      talkingPoints: points.get(p.id) ?? [],
      pinnedNote: short(pinned.get(p.id) ?? null, 400),
    };
  });
  list.sort((a, b) => a.name.localeCompare(b.name));

  const due = duePeople(db, now, { soon: true });
  return {
    version: 1,
    generatedAt: now.toISOString(),
    today,
    due: due.filter((d) => d.health === 'due').map((d) => ({ id: d.id, dueInDays: d.dueInDays })),
    soon: due.filter((d) => d.health === 'soon').map((d) => ({ id: d.id, dueInDays: d.dueInDays })),
    reminders: dueReminders(db, today, 7).map((r) => ({
      id: r.id,
      title: r.title,
      dueOn: r.dueOn,
      lateBy: r.lateBy,
      personId: r.person?.id ?? null,
      personName: r.person?.name ?? null,
    })),
    dates: upcomingDates(db, today, 14).map((d) => ({
      personId: d.person.id,
      name: d.person.name,
      kind: d.kind,
      label: d.label,
      daysAway: d.daysAway,
    })),
    people: list,
  };
}
