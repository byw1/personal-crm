import {
  and,
  companies,
  customFields,
  desc,
  eq,
  files,
  inArray,
  isNotNull,
  notes,
  people,
  sql,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { formatBytes, fullName } from '@crm/core';
import { restoreField } from './fields';
import { refreshLastTouch } from './mutations';

/**
 * The trash. Deleting a person, company, note, touch, file or custom field only stamps
 * `deleted_at`; it stays here, restorable, until it's deleted for good or the
 * trash is emptied. This replaces "Are you sure?" dialogs: every delete is
 * instant and can be taken back.
 */

export type TrashKind = 'person' | 'company' | 'note' | 'touch' | 'file' | 'field';
export const TRASH_KINDS: TrashKind[] = ['person', 'company', 'note', 'touch', 'file', 'field'];

export interface TrashItem {
  kind: TrashKind;
  id: string;
  title: string;
  detail: string | null;
  deletedAt: Date;
  /** Where it lives once restored. */
  href: string | null;
}

const excerpt = (s: string | null, n = 120) => {
  if (!s) return null;
  const one = s
    .replace(/@\[([^\]]+)\]\([^)]+\)/g, '@$1')
    .replace(/\s+/g, ' ')
    .trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

export function listTrash(db: Database): TrashItem[] {
  const items: TrashItem[] = [];
  for (const p of db
    .select()
    .from(people)
    .where(isNotNull(people.deletedAt))
    .orderBy(desc(people.deletedAt))
    .all()) {
    items.push({
      kind: 'person',
      id: p.id,
      title: fullName(p),
      detail: p.summary ?? p.city,
      deletedAt: p.deletedAt!,
      href: `/people/${p.id}`,
    });
  }
  for (const c of db.select().from(companies).where(isNotNull(companies.deletedAt)).all()) {
    items.push({
      kind: 'company',
      id: c.id,
      title: c.name,
      detail: c.summary ?? c.website,
      deletedAt: c.deletedAt!,
      href: `/companies/${c.id}`,
    });
  }
  for (const n of db.select().from(notes).where(isNotNull(notes.deletedAt)).all()) {
    items.push({
      kind: 'note',
      id: n.id,
      title: excerpt(n.body, 80) ?? 'Empty note',
      detail: null,
      deletedAt: n.deletedAt!,
      href: n.personId ? `/people/${n.personId}` : n.companyId ? `/companies/${n.companyId}` : null,
    });
  }
  const trashedTouches = db.select().from(touches).where(isNotNull(touches.deletedAt)).all();
  const who = trashedTouches.length
    ? db
        .select({ touchId: touchPeople.touchId, person: people })
        .from(touchPeople)
        .innerJoin(people, eq(people.id, touchPeople.personId))
        .where(
          inArray(
            touchPeople.touchId,
            trashedTouches.map((t) => t.id),
          ),
        )
        .all()
    : [];
  for (const t of trashedTouches) {
    const with_ = who.filter((w) => w.touchId === t.id).map((w) => w.person);
    const names = with_.map((p) => fullName(p));
    items.push({
      kind: 'touch',
      id: t.id,
      title: `${t.kind[0]!.toUpperCase()}${t.kind.slice(1)} with ${names.join(', ') || 'someone'}`,
      detail: excerpt(t.body),
      deletedAt: t.deletedAt!,
      href: with_[0] ? `/people/${with_[0].id}` : null,
    });
  }
  for (const { file: f, person: p, note: n } of db
    .select({ file: files, person: people, note: notes })
    .from(files)
    .leftJoin(notes, eq(notes.id, files.noteId))
    .leftJoin(people, sql`${people.id} = coalesce(${files.personId}, ${notes.personId})`)
    .where(isNotNull(files.deletedAt))
    .all()) {
    items.push({
      kind: 'file',
      id: f.id,
      title: f.name,
      detail: [formatBytes(f.size), p ? `on ${fullName(p)}` : null].filter(Boolean).join(' '),
      deletedAt: f.deletedAt!,
      href: p ? `/people/${p.id}` : n?.companyId ? `/companies/${n.companyId}` : null,
    });
  }
  for (const f of db
    .select({
      field: customFields,
      people: sql<number>`(select count(*) from custom_values v where v.field_id = custom_fields.id)`,
    })
    .from(customFields)
    .where(isNotNull(customFields.deletedAt))
    .all()) {
    items.push({
      kind: 'field',
      id: f.field.id,
      title: f.field.name,
      detail: `Filled in for ${f.people} ${f.people === 1 ? 'person' : 'people'}`,
      deletedAt: f.field.deletedAt!,
      href: null,
    });
  }
  return items.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

export function trashCount(db: Database): number {
  const row = db.$client
    .prepare(
      `select (select count(*) from people where deleted_at is not null)
            + (select count(*) from companies where deleted_at is not null)
            + (select count(*) from notes where deleted_at is not null)
            + (select count(*) from touches where deleted_at is not null)
            + (select count(*) from files where deleted_at is not null)
            + (select count(*) from custom_fields where deleted_at is not null) as n`,
    )
    .get() as { n: number };
  return row.n;
}

const touchPeopleIds = (db: Database, touchId: string) =>
  db
    .select({ personId: touchPeople.personId })
    .from(touchPeople)
    .where(eq(touchPeople.touchId, touchId))
    .all()
    .map((r) => r.personId);

/** Put something in the trash. */
export function moveToTrash(db: Database, kind: TrashKind, id: string): void {
  setDeleted(db, kind, id, new Date());
}

/** Take something out of the trash. */
export function restoreFromTrash(db: Database, kind: TrashKind, id: string): void {
  setDeleted(db, kind, id, null);
}

function setDeleted(db: Database, kind: TrashKind, id: string, at: Date | null) {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    switch (kind) {
      case 'person':
        t.update(people).set({ deletedAt: at }).where(eq(people.id, id)).run();
        break;
      case 'company':
        t.update(companies).set({ deletedAt: at }).where(eq(companies.id, id)).run();
        break;
      case 'note':
        t.update(notes).set({ deletedAt: at }).where(eq(notes.id, id)).run();
        break;
      case 'touch':
        t.update(touches).set({ deletedAt: at }).where(eq(touches.id, id)).run();
        refreshLastTouch(t, touchPeopleIds(t, id));
        break;
      case 'file':
        t.update(files).set({ deletedAt: at }).where(eq(files.id, id)).run();
        break;
      case 'field':
        if (at) t.update(customFields).set({ deletedAt: at }).where(eq(customFields.id, id)).run();
        else restoreField(t, id);
        break;
    }
  });
}

/** Delete for good. Only things already in the trash can be purged. */
export function purge(db: Database, kind: TrashKind, id: string): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    switch (kind) {
      case 'person': {
        const touchIds = t
          .select({ id: touchPeople.touchId })
          .from(touchPeople)
          .where(eq(touchPeople.personId, id))
          .all()
          .map((r) => r.id);
        t.delete(people)
          .where(and(eq(people.id, id), isNotNull(people.deletedAt)))
          .run();
        deleteOrphanTouches(t, touchIds);
        break;
      }
      case 'company':
        t.delete(companies)
          .where(and(eq(companies.id, id), isNotNull(companies.deletedAt)))
          .run();
        break;
      case 'note':
        t.delete(notes)
          .where(and(eq(notes.id, id), isNotNull(notes.deletedAt)))
          .run();
        break;
      case 'touch':
        t.delete(touches)
          .where(and(eq(touches.id, id), isNotNull(touches.deletedAt)))
          .run();
        break;
      case 'file':
        t.delete(files)
          .where(and(eq(files.id, id), isNotNull(files.deletedAt)))
          .run();
        break;
      case 'field':
        t.delete(customFields)
          .where(and(eq(customFields.id, id), isNotNull(customFields.deletedAt)))
          .run();
        break;
    }
  });
}

/** A touch whose people are all gone for good has nothing left to show. */
function deleteOrphanTouches(db: Database, touchIds: string[]) {
  if (touchIds.length === 0) return;
  db.delete(touches)
    .where(
      and(
        inArray(touches.id, touchIds),
        sql`not exists (select 1 from touch_people tp where tp.touch_id = touches.id)`,
      ),
    )
    .run();
}

/** Empty the trash, or only what has been in it longer than `olderThanDays`. */
export function emptyTrash(db: Database, olderThanDays?: number): number {
  const cutoff = olderThanDays == null ? null : new Date(Date.now() - olderThanDays * 86_400_000);
  const items = listTrash(db).filter((i) => !cutoff || i.deletedAt < cutoff);
  // Files, notes and touches first, so purging a person doesn't double-count them.
  const order: TrashKind[] = ['file', 'note', 'touch', 'field', 'company', 'person'];
  db.transaction((tx) => {
    for (const kind of order)
      for (const i of items) if (i.kind === kind) purge(tx as unknown as Database, kind, i.id);
  });
  return items.length;
}
