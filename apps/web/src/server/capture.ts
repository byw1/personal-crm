import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appSettings, and, contactMethods, eq, isNull, people, searchIndex, sql } from '@crm/db';
import {
  emptyContact,
  fullName,
  guessContactKind,
  nameKey,
  parsePastedContact,
  phoneKey,
  normalizeContact,
  type ImportedContact,
} from '@crm/core';
import { db } from './db';
import * as m from './model/mutations';
import { planImportContacts } from './model/imports';
import { isVisiblePerson, visiblePerson, visibleSearch } from './platform/private';

/**
 * Quick capture from outside the app: the iOS Shortcut (with a key, since it
 * has no session cookie) and the bookmarklet (which opens /capture in the
 * signed-in browser). Adding someone reuses the import code, so capturing a
 * person you already have fills them in instead of making a copy.
 */

const KEY_SETTING = 'capture.keyHash';
const hash = (key: string) => createHash('sha256').update(key).digest('hex');

export function createCaptureKey(): string {
  const key = `crmk_${randomBytes(24).toString('base64url')}`;
  db()
    .insert(appSettings)
    .values({ key: KEY_SETTING, value: hash(key) })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: hash(key) } })
    .run();
  return key;
}

export function hasCaptureKey(): boolean {
  return !!db().select().from(appSettings).where(eq(appSettings.key, KEY_SETTING)).get()?.value;
}

/** Does this `Authorization: Bearer …` header carry the current key? */
export function checkCaptureKey(header: string | null): boolean {
  const key = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!key) return false;
  const stored = db()
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, KEY_SETTING))
    .get()?.value;
  if (typeof stored !== 'string') return false;
  const a = Buffer.from(hash(key));
  const b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface CaptureInput {
  name?: string;
  email?: string;
  phone?: string;
  company?: string;
  title?: string;
  link?: string;
  note?: string;
  /** Anything pasted or shared (a signature, a page title): fills what's missing. */
  text?: string;
  /** Sent with a key, not by you signed in: private people stay unknown to it. */
  byKey?: boolean;
}

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Add someone, or fill in the person you already have with these details. */
export function capturePerson(input: CaptureInput): { id: string; name: string; created: boolean } {
  const pasted = parsePastedContact([s(input.text), s(input.name)].filter(Boolean).join('\n'));
  const c: ImportedContact = emptyContact();
  const parts = s(input.name).split(/\s+/).filter(Boolean);
  c.firstName = parts[0] ?? pasted.firstName;
  c.lastName = parts.length > 1 ? parts.slice(1).join(' ') : parts.length ? null : pasted.lastName;
  c.company = s(input.company) || pasted.company;
  c.title = s(input.title) || pasted.title;
  const email = s(input.email) || pasted.email;
  const phone = s(input.phone) || pasted.phone;
  const link = s(input.link) || pasted.link;
  if (email) c.emails.push({ value: email, label: null });
  if (phone) c.phones.push({ value: phone, label: null });
  if (link)
    c.links.push({
      value: link,
      label: guessContactKind(link) === 'social' && /linkedin/i.test(link) ? 'LinkedIn' : null,
    });
  c.city = pasted.city;
  c.note = s(input.note) || null;
  if (!c.firstName)
    throw new m.InputError('Give at least a name, or text with a name or email in it.');

  const [row] = planImportContacts(db(), [c]);
  const mergeIntoId =
    row?.match?.why === 'detail' && !(input.byKey && !isVisiblePerson(db(), row.match.id))
      ? row.match.id
      : null;
  const res = m.importContacts(db(), [{ contact: c, mergeIntoId }], { source: 'capture' });
  const id = res.created[0] ?? res.updated[0]!;
  const p = db().select().from(people).where(eq(people.id, id)).get()!;
  return { id, name: fullName(p), created: res.created.length > 0 };
}

/**
 * Who someone means by "Sarah", "sarah@x.io" or a person id. Exact details
 * first, then an exact full name, then search; ambiguous answers list the
 * candidates instead of guessing.
 */
export function resolvePerson(
  who: string,
  opts: { byKey?: boolean } = {},
): { id: string; name: string } | { candidates: { id: string; name: string }[] } {
  const q = who.trim();
  if (!q) return { candidates: [] };
  const live = and(
    isNull(people.deletedAt),
    isNull(people.archivedAt),
    opts.byKey ? visiblePerson : undefined,
  );
  const named = (id: string) => {
    const p = db().select().from(people).where(eq(people.id, id)).get();
    return p && !(opts.byKey && p.private) ? { id, name: fullName(p) } : null;
  };
  if (/^per_/.test(q)) {
    const hit = named(q);
    if (hit) return hit;
  }
  const kind = guessContactKind(q);
  if (kind === 'email' || kind === 'phone' || kind === 'social' || kind === 'url') {
    const rows = db()
      .select({
        personId: contactMethods.personId,
        kind: contactMethods.kind,
        value: contactMethods.value,
      })
      .from(contactMethods)
      .innerJoin(people, eq(people.id, contactMethods.personId))
      .where(live)
      .all();
    const want =
      kind === 'phone' ? phoneKey(q) : normalizeContact(kind === 'email' ? 'email' : 'url', q);
    const hit = rows.find((r) =>
      kind === 'phone'
        ? r.kind === 'phone' && phoneKey(r.value) === want
        : normalizeContact(r.kind === 'email' ? 'email' : 'url', r.value) === want,
    );
    if (hit) return named(hit.personId)!;
  }
  const everyone = db()
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
    })
    .from(people)
    .where(live)
    .all();
  const key = nameKey(q, null);
  const exact = everyone.filter(
    (p) =>
      nameKey(p.firstName, p.lastName) === key ||
      (p.nickname && nameKey(p.nickname, p.lastName) === key),
  );
  if (exact.length === 1) return { id: exact[0]!.id, name: fullName(exact[0]!) };
  const hits = exact.length
    ? []
    : searchIndex(db(), q, {
        kinds: ['person'],
        limit: 6,
        only: opts.byKey ? visibleSearch : undefined,
      });
  const pool = exact.length > 1 ? exact.map((p) => p.id) : hits.map((h) => h.id);
  const candidates = pool.map(named).filter((x): x is { id: string; name: string } => !!x);
  // A nickname or a typo is a guess: offer it, don't log against it.
  const guess = hits.some((h) => h.match !== 'exact');
  if (candidates.length === 1 && !guess) return candidates[0]!;
  return { candidates };
}

export const TOUCH_KINDS = ['call', 'text', 'meet', 'video', 'email', 'social', 'other'] as const;

/** Log a touch with someone, found by name, email, phone or id. */
export function captureTouch(input: {
  who: string;
  kind?: string;
  note?: string;
  byKey?: boolean;
}) {
  const found = resolvePerson(input.who, { byKey: input.byKey });
  if (!('id' in found)) return { ok: false as const, candidates: found.candidates };
  const kind = (TOUCH_KINDS as readonly string[]).includes(s(input.kind).toLowerCase())
    ? (s(input.kind).toLowerCase() as m.TouchKind)
    : 'other';
  const touchId = m.logTouch(db(), { personIds: [found.id], kind, body: s(input.note) || null });
  return { ok: true as const, touchId, person: found };
}

/** For the capture page: is there someone with this link already (their LinkedIn, say)? */
export function personWithLink(link: string): { id: string; name: string } | null {
  if (!link) return null;
  const want = normalizeContact('url', link);
  const hit = db()
    .select({ personId: contactMethods.personId })
    .from(contactMethods)
    .innerJoin(people, eq(people.id, contactMethods.personId))
    .where(
      and(
        isNull(people.deletedAt),
        sql`${contactMethods.kind} in ('url','social')`,
        eq(contactMethods.normalized, want ?? ''),
      ),
    )
    .get();
  if (!hit) return null;
  const p = db().select().from(people).where(eq(people.id, hit.personId)).get()!;
  return { id: p.id, name: fullName(p) };
}
