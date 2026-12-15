import { appSettings, eq, type Database } from '@crm/db';
import { cleanPeopleQuery } from '@/lib/people-query';
import { InputError } from './mutations';

/**
 * Smart lists: named, saved People filters ("Starred in London", "Due this
 * week"). A list is just a cleaned query string for /people, so anything the
 * People screen can filter on can be saved, and new filters work in lists
 * without changes here. Saved lists live in app_settings under one key, so
 * they need no table of their own.
 */

export interface SmartList {
  id: string;
  name: string;
  /** Cleaned /people query string, e.g. `starred=1&city=London`. */
  query: string;
  builtIn?: boolean;
}

const KEY = 'smart_lists';

/** Always there, can't be deleted. */
export const BUILT_IN_LISTS: SmartList[] = [
  { id: 'sl_starred', name: 'Starred', query: 'starred=1', builtIn: true },
  { id: 'sl_due', name: 'Due for a check-in', query: 'health=due', builtIn: true },
  { id: 'sl_never', name: 'Never in touch', query: 'touched=never', builtIn: true },
  { id: 'sl_new', name: 'Added in the last 30 days', query: 'added=30&sort=added', builtIn: true },
];

function readSaved(db: Database): SmartList[] {
  const row = db.select().from(appSettings).where(eq(appSettings.key, KEY)).get();
  const v = row?.value;
  if (!Array.isArray(v)) return [];
  return v.filter(
    (x): x is SmartList =>
      !!x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.query === 'string',
  );
}

function writeSaved(db: Database, lists: SmartList[]) {
  const value = lists.map(({ id, name, query }) => ({ id, name, query }));
  db.insert(appSettings)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
    .run();
}

export function allSmartLists(db: Database): SmartList[] {
  return [...BUILT_IN_LISTS, ...readSaved(db)];
}

export function savedSmartLists(db: Database): SmartList[] {
  return readSaved(db);
}

export function saveSmartList(db: Database, input: { name: string; query: string }): SmartList {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new InputError('Give the list a name.');
  const query = cleanPeopleQuery(input.query);
  if (!query) throw new InputError('Filter the list first, then save it.');
  const lists = readSaved(db);
  const same = lists.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (same) {
    // Saving under an existing name updates that list.
    same.query = query;
    writeSaved(db, lists);
    return same;
  }
  const list = { id: `sl_${crypto.randomUUID().slice(0, 8)}`, name, query };
  writeSaved(db, [...lists, list]);
  return list;
}

export function renameSmartList(db: Database, id: string, name: string): void {
  const clean = name.trim().slice(0, 80);
  if (!clean) throw new InputError('Give the list a name.');
  const lists = readSaved(db);
  const l = lists.find((x) => x.id === id);
  if (!l) throw new InputError('That list is gone.');
  l.name = clean;
  writeSaved(db, lists);
}

/** Removes a saved list; returns it and its position so it can be put back. */
export function deleteSmartList(
  db: Database,
  id: string,
): { list: SmartList; index: number } | null {
  const lists = readSaved(db);
  const index = lists.findIndex((l) => l.id === id);
  if (index < 0) return null;
  const [list] = lists.splice(index, 1);
  writeSaved(db, lists);
  return { list: list!, index };
}

export function restoreSmartList(db: Database, list: SmartList, index: number): void {
  const lists = readSaved(db).filter((l) => l.id !== list.id);
  lists.splice(Math.min(index, lists.length), 0, list);
  writeSaved(db, lists);
}
