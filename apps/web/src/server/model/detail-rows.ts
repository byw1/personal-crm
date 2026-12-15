import {
  contactMethods,
  eq,
  importantDates,
  positions,
  relationships,
  talkingPoints,
  type Database,
} from '@crm/db';

/**
 * The small rows on a person page (emails, jobs, dates, relationships,
 * talking points) are deleted outright, not trashed. `removeDetail` hands
 * back the row as it was so an Undo can put it back exactly, same id and all.
 */

const TABLES = {
  contact: contactMethods,
  position: positions,
  date: importantDates,
  relationship: relationships,
  talkingPoint: talkingPoints,
} as const;

export type DetailKind = keyof typeof TABLES;

export interface DetailSnapshot {
  kind: DetailKind;
  row: Record<string, unknown>;
}

export function removeDetail(db: Database, kind: DetailKind, id: string): DetailSnapshot | null {
  const table = TABLES[kind];
  const row = db.select().from(table).where(eq(table.id, id)).get();
  if (!row) return null;
  db.delete(table).where(eq(table.id, id)).run();
  return { kind, row: row as Record<string, unknown> };
}

export function restoreDetail(db: Database, snap: DetailSnapshot): void {
  const table = TABLES[snap.kind];
  // The row came out of this table a moment ago, so its shape matches.
  db.insert(table)
    .values(snap.row as never)
    .onConflictDoNothing()
    .run();
}
