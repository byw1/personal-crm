import { and, asc, events, gt, lt, sql, type Database } from '@crm/db';
import { notesJson, personJson, remindersJson, tagName, touchesJson } from './data';

/**
 * Event types. Database triggers (migration 0008_platform) write a row to
 * `events` for each, whatever made the change. Rules start from one, and
 * webhooks and `GET /api/v1/events` send them on.
 */
export const EVENT_TYPES = [
  { type: 'person.created', label: 'Someone is added' },
  { type: 'touch.logged', label: 'A touch is logged' },
  { type: 'note.created', label: 'A note is written' },
  { type: 'tag.added', label: 'Someone is tagged' },
  { type: 'reminder.created', label: 'A reminder is added' },
  { type: 'reminder.completed', label: 'A reminder is done' },
  { type: 'person.deleted', label: 'Someone is deleted' },
  { type: 'person.restored', label: 'Someone is restored from the trash' },
] as const;

export type EventType = (typeof EVENT_TYPES)[number]['type'];

export const isEventType = (t: string): t is EventType => EVENT_TYPES.some((e) => e.type === t);

export const eventLabel = (t: string) => EVENT_TYPES.find((e) => e.type === t)?.label ?? t;

export interface EventRow {
  seq: number;
  type: string;
  personId: string | null;
  subjectId: string | null;
  depth: number;
  createdAt: Date;
}

/** What a webhook receives and `GET /api/v1/events` lists. */
export interface EventJson {
  id: string;
  seq: number;
  type: string;
  occurredAt: string;
  person: ReturnType<typeof personJson>;
  touch?: ReturnType<typeof touchesJson>[number] | null;
  note?: ReturnType<typeof notesJson>[number] | null;
  reminder?: ReturnType<typeof remindersJson>[number] | null;
  tag?: string | null;
}

export function eventJson(db: Database, e: EventRow): EventJson {
  const out: EventJson = {
    id: `evt_${e.seq}`,
    seq: e.seq,
    type: e.type,
    occurredAt: e.createdAt.toISOString(),
    person: e.personId ? personJson(db, e.personId) : null,
  };
  const id = e.subjectId;
  if (!id) return out;
  if (e.type === 'touch.logged') out.touch = touchesJson(db, { ids: [id] })[0] ?? null;
  if (e.type === 'note.created') out.note = notesJson(db, { ids: [id] })[0] ?? null;
  if (e.type.startsWith('reminder.')) out.reminder = remindersJson(db, { ids: [id] })[0] ?? null;
  if (e.type === 'tag.added') out.tag = tagName(db, id);
  return out;
}

export function eventsAfter(db: Database, seq: number, limit = 100): EventRow[] {
  return db
    .select()
    .from(events)
    .where(gt(events.seq, seq))
    .orderBy(asc(events.seq))
    .limit(limit)
    .all();
}

export function latestEventSeq(db: Database): number {
  return (
    db
      .select({ s: sql<number>`coalesce(max(${events.seq}), 0)` })
      .from(events)
      .get()?.s ?? 0
  );
}

/** Keep 30 days of events. */
export function pruneEvents(db: Database, now = Date.now()): void {
  db.delete(events)
    .where(and(lt(events.createdAt, new Date(now - 30 * 86_400_000))))
    .run();
}
