/**
 * Past conversations from a file: WhatsApp chats (one touch per day you
 * wrote, one per call) and another CRM's log of calls, meetings and notes.
 *
 * Every touch made here has a key in `auto_touches`, so importing the same
 * or a newer export again only adds what's new, and one you deleted stays
 * deleted. Rules and webhooks don't hear about any of it.
 */
import { createHash } from 'node:crypto';
import {
  and,
  autoTouches,
  contactMethods,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  notes,
  people,
  touches,
  touchPeople,
  type Database,
} from '@crm/db';
import {
  fullName,
  nameKey,
  parseDay,
  phoneKey,
  splitName,
  type ChatDay,
  type HistoryItem,
} from '@crm/core';
import {
  createNote,
  createPerson,
  addContact,
  dropEvents,
  logTouch,
  refreshLastTouch,
  type TouchKind,
} from './mutations';

export interface MatchedPerson {
  id: string;
  name: string;
}

export interface Who {
  name: string | null;
  email?: string | null;
  phone?: string | null;
}

/** How a chat app names someone who isn't in the phone's contacts. */
const looksLikePhone = (v: string) => /^\+?[\d\s().-]{7,}$/.test(v);

/**
 * Who each of these is here: by email or phone, else by full name or
 * nickname when exactly one person has it. A first name alone only counts
 * when a single person has it and nothing else fits.
 */
export function matchPeople(db: Database, list: Who[]): (MatchedPerson | null)[] {
  const everyone = db
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
    })
    .from(people)
    .where(isNull(people.deletedAt))
    .all();
  const names = new Map(everyone.map((p) => [p.id, fullName(p)]));
  const index = () => new Map<string, string | null>();
  // Null once a second person has the same key: then it says nothing.
  const put = (m: Map<string, string | null>, k: string, id: string) =>
    m.set(k, m.has(k) && m.get(k) !== id ? null : id);
  const byFull = index();
  const byShort = index();
  const byDetail = index();
  for (const p of everyone) {
    put(byFull, nameKey(p.firstName, p.lastName), p.id);
    put(byShort, nameKey(p.firstName, null), p.id);
    if (p.nickname) {
      const n = splitName(p.nickname);
      put(p.nickname.includes(' ') ? byFull : byShort, nameKey(n.firstName, n.lastName), p.id);
    }
  }
  for (const m of db
    .select({
      kind: contactMethods.kind,
      value: contactMethods.value,
      personId: contactMethods.personId,
    })
    .from(contactMethods)
    .where(inArray(contactMethods.kind, ['email', 'phone']))
    .all()) {
    if (!names.has(m.personId)) continue;
    const k = m.kind === 'email' ? m.value.trim().toLowerCase() : phoneKey(m.value);
    if (k) put(byDetail, k, m.personId);
  }
  return list.map((w) => {
    const name = w.name?.trim() ?? '';
    const phone = w.phone ?? (looksLikePhone(name) ? name : null);
    const n = splitName(name);
    const id =
      (w.email && byDetail.get(w.email.trim().toLowerCase())) ||
      (phone && byDetail.get(phoneKey(phone) ?? '')) ||
      (n.firstName && byFull.get(nameKey(n.firstName, n.lastName))) ||
      (n.firstName && !n.lastName && byShort.get(nameKey(n.firstName, null))) ||
      null;
    return id ? { id, name: names.get(id)! } : null;
  });
}

export interface HistoryResult {
  touches: number;
  notes: number;
  /** Already here from an earlier import, or logged by hand. */
  already: number;
  /** For undo. */
  made: { touchIds: string[]; noteIds: string[]; personIds: string[] };
}

const empty = (): HistoryResult => ({
  touches: 0,
  notes: 0,
  already: 0,
  made: { touchIds: [], noteIds: [], personIds: [] },
});

/** A local day and time as an instant, never in the future; null for a day that isn't one. */
function instant(day: string, time: string | null, now: Date): Date | null {
  if (!parseDay(day)) return null;
  const t = time && /^\d{2}:\d{2}$/.test(time) ? time : '12:00';
  const at = new Date(`${day}T${t}:00`);
  if (Number.isNaN(+at)) return null;
  // Later today can only be a clock or time zone difference; tomorrow is a mistake.
  if (+at > +now) return +at - +now < 26 * 3600_000 ? now : null;
  return at;
}

/** You logged one of these by hand between these times. */
function byHand(db: Database, personId: string, kinds: TouchKind[], from: Date, to: Date): boolean {
  return !!db
    .select({ id: touches.id })
    .from(touches)
    .innerJoin(touchPeople, eq(touchPeople.touchId, touches.id))
    .leftJoin(autoTouches, eq(autoTouches.touchId, touches.id))
    .where(
      and(
        eq(touchPeople.personId, personId),
        isNull(touches.deletedAt),
        isNull(autoTouches.key),
        inArray(touches.kind, kinds),
        gte(touches.occurredAt, from),
        lte(touches.occurredAt, to),
      ),
    )
    .get();
}

function known(db: Database, source: 'whatsapp' | 'history', key: string) {
  return db
    .select()
    .from(autoTouches)
    .where(and(eq(autoTouches.source, source), eq(autoTouches.key, key)))
    .get();
}

function livePeople(db: Database, ids: string[]): Set<string> {
  const unique = [...new Set(ids)];
  const out = new Set<string>();
  for (let i = 0; i < unique.length; i += 500)
    for (const r of db
      .select({ id: people.id })
      .from(people)
      .where(and(inArray(people.id, unique.slice(i, i + 500)), isNull(people.deletedAt)))
      .all())
      out.add(r.id);
  return out;
}

export interface ChatImport {
  /** Who the chat is with: someone here, or a name (or number) to add. */
  personId: string | null;
  addAs: string | null;
  /** The group's name, when it's a group. */
  group: string | null;
  days: ChatDay[];
}

function chatBody(d: ChatDay, group: string | null): string {
  const counts = [`${d.sent} sent`];
  if (d.received) counts.push(`${d.received} received`);
  const head = `${group ? `WhatsApp group “${group}”` : 'WhatsApp'}: ${counts.join(', ')}.`;
  return d.transcript ? `${head}\n\n${d.transcript}` : head;
}

/** Log WhatsApp chats. */
export function importChats(
  db: Database,
  chats: ChatImport[],
  opts: { now?: Date } = {},
): HistoryResult {
  const now = opts.now ?? new Date();
  const result = empty();
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const live = livePeople(
      t,
      chats.flatMap((c) => c.personId ?? []),
    );
    const added = new Map<string, string>();
    for (const c of chats) {
      let personId = c.personId && live.has(c.personId) ? c.personId : null;
      const name = c.addAs?.trim();
      if (!personId && name) {
        personId = added.get(name.toLowerCase()) ?? null;
        if (!personId) {
          const phone = looksLikePhone(name);
          personId = createPerson(t, {
            ...(phone ? { firstName: name } : splitName(name)),
            source: 'import:whatsapp',
          });
          if (phone) addContact(t, personId, { kind: 'phone', value: name, label: 'mobile' });
          added.set(name.toLowerCase(), personId);
          result.made.personIds.push(personId);
        }
      }
      if (!personId) continue;
      const suffix = c.group ? `:${c.group.toLowerCase()}` : '';
      for (const d of c.days) {
        const at = instant(d.day, d.time, now);
        if (!at) continue;
        if (d.sent > 0) {
          const key = `${personId}:${d.day}${suffix}`;
          const body = chatBody(d, c.group);
          const existing = known(t, 'whatsapp', key);
          if (existing) {
            // A newer export of the same chat may have more of that day.
            if (existing.touchId)
              t.update(touches)
                .set({ body })
                .where(and(eq(touches.id, existing.touchId), isNull(touches.deletedAt)))
                .run();
            result.already++;
          } else {
            const from = new Date(`${d.day}T00:00:00`);
            const to = new Date(`${d.day}T23:59:59.999`);
            const touchId = byHand(t, personId, ['text'], from, to)
              ? null
              : logTouch(t, { personIds: [personId], kind: 'text', occurredAt: at, body });
            t.insert(autoTouches).values({ source: 'whatsapp', key, personId, touchId }).run();
            if (touchId) result.made.touchIds.push(touchId);
            else result.already++;
          }
        }
        for (const call of c.group ? [] : d.calls) {
          const when = instant(d.day, call.time, now);
          if (!when) continue;
          const key = `${personId}:${d.day}:call:${call.time}`;
          if (known(t, 'whatsapp', key)) {
            result.already++;
            continue;
          }
          const margin = 2 * 3600_000;
          const touchId = byHand(
            t,
            personId,
            ['call', 'video'],
            new Date(+when - margin),
            new Date(+when + margin),
          )
            ? null
            : logTouch(t, {
                personIds: [personId],
                kind: call.video ? 'video' : 'call',
                occurredAt: when,
                body: `WhatsApp ${call.video ? 'video ' : ''}call${call.minutes ? `, ${call.minutes} min` : ''}.`,
              });
          t.insert(autoTouches).values({ source: 'whatsapp', key, personId, touchId }).run();
          if (touchId) result.made.touchIds.push(touchId);
          else result.already++;
        }
      }
    }
    dropEvents(t, 'touch.logged', result.made.touchIds);
  });
  result.touches = result.made.touchIds.length;
  return result;
}

/** The same person across rows: by email, else phone, else name. */
export const whoKey = (w: Who): string => (w.email || w.phone || w.name || '').trim().toLowerCase();

/**
 * Log another CRM's history, matching each row to a person here. With
 * `addMissing`, someone who isn't here is added; otherwise their rows are
 * left out.
 */
export function importHistory(
  db: Database,
  items: HistoryItem[],
  opts: { addMissing?: boolean; now?: Date } = {},
): HistoryResult {
  const now = opts.now ?? new Date();
  const result = empty();
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const whos = new Map(items.map((i) => [whoKey(i.who), i.who]));
    const found = matchPeople(t, [...whos.values()]);
    const ids = new Map([...whos.keys()].map((k, n) => [k, found[n]?.id ?? null]));
    if (opts.addMissing)
      for (const [key, w] of whos) {
        if (ids.get(key) || !key) continue;
        const name = w.name?.trim() || w.email?.split('@')[0] || w.phone!;
        const id = createPerson(t, {
          ...splitName(name),
          email: w.email,
          phone: w.phone,
          source: 'import:history',
        });
        ids.set(key, id);
        result.made.personIds.push(id);
      }
    // Two identical rows in one file are two things that happened, so count them apart.
    const repeats = new Map<string, number>();
    for (const i of items) {
      const personId = ids.get(whoKey(i.who));
      const at = personId ? instant(i.day, i.time, now) : null;
      if (!personId || !at) continue;
      const body = i.body?.trim() || null;
      if (i.kind === 'note') {
        if (!body) continue;
        const same = t
          .select({ id: notes.id })
          .from(notes)
          .where(and(eq(notes.personId, personId), eq(notes.body, body)))
          .get();
        if (same) {
          result.already++;
          continue;
        }
        const id = createNote(t, { body, personId });
        t.update(notes).set({ createdAt: at }).where(eq(notes.id, id)).run();
        result.made.noteIds.push(id);
        continue;
      }
      const base = createHash('sha256')
        .update(JSON.stringify([personId, i.day, i.time, i.kind, body]))
        .digest('hex')
        .slice(0, 32);
      const n = repeats.get(base) ?? 0;
      repeats.set(base, n + 1);
      const key = n ? `${base}:${n}` : base;
      if (known(t, 'history', key)) {
        result.already++;
        continue;
      }
      const touchId = logTouch(t, {
        personIds: [personId],
        kind: i.kind,
        occurredAt: at,
        body,
      });
      t.insert(autoTouches).values({ source: 'history', key, personId, touchId }).run();
      result.made.touchIds.push(touchId);
    }
    dropEvents(t, 'touch.logged', result.made.touchIds);
    dropEvents(t, 'note.created', result.made.noteIds);
  });
  result.touches = result.made.touchIds.length;
  result.notes = result.made.noteIds.length;
  return result;
}

/**
 * Take back an import: its touches and notes go for good, and so do their
 * keys, so the same file can be imported again. People it added go to the
 * trash, in case something was written about them since.
 */
export function undoHistoryImport(db: Database, made: HistoryResult['made']): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const chunks = (ids: string[]) =>
      Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) =>
        ids.slice(i * 500, i * 500 + 500),
      );
    const affected = new Set<string>();
    for (const ids of chunks(made.touchIds)) {
      for (const r of t
        .select({ personId: touchPeople.personId })
        .from(touchPeople)
        .where(inArray(touchPeople.touchId, ids))
        .all())
        affected.add(r.personId);
      t.delete(autoTouches).where(inArray(autoTouches.touchId, ids)).run();
      t.delete(touches).where(inArray(touches.id, ids)).run();
    }
    for (const ids of chunks(made.noteIds)) t.delete(notes).where(inArray(notes.id, ids)).run();
    refreshLastTouch(t, [...affected]);
    for (const ids of chunks(made.personIds))
      t.update(people).set({ deletedAt: new Date() }).where(inArray(people.id, ids)).run();
  });
}
