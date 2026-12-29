import { describe, it, expect, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  contactMethods,
  createDb,
  eq,
  notes,
  openSqlite,
  people,
  searchIndex,
  touches,
  upgradeOpen,
  type Database,
} from '@crm/db';
import * as m from '../src/server/model/mutations';
import * as trash from '../src/server/model/trash';
import * as lists from '../src/server/model/smart-lists';
import { removeDetail, restoreDetail } from '../src/server/model/detail-rows';
import { bestScore, fuzzyScore } from '../src/lib/fuzzy';
import { eventStep, matchSequence, parseShortcut, shortcutLabel } from '../src/lib/shortcuts';
import { DEFAULT_MENU, MAX_PINNED, cleanMenu, moveItem } from '../src/lib/menu';
import { menuSetting, saveMenu } from '../src/server/model/menu';
import { NAV_GROUPS, NAV_ITEMS } from '../src/components/nav-items';
import { cleanPeopleQuery, isFiltered, parsePeopleQuery } from '../src/lib/people-query';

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

const person = (id: string) => db.select().from(people).where(eq(people.id, id)).get();

describe('fuzzy matching', () => {
  it('ranks exact, prefix and word matches above scattered letters', () => {
    expect(fuzzyScore('people', 'People')).toBeGreaterThan(fuzzyScore('peo', 'People'));
    expect(fuzzyScore('peo', 'People')).toBeGreaterThan(fuzzyScore('per', 'New person'));
    expect(fuzzyScore('per', 'New person')).toBeGreaterThan(fuzzyScore('np', 'New person'));
    expect(fuzzyScore('np', 'New person')).toBeGreaterThan(0);
    expect(fuzzyScore('xyz', 'New person')).toBe(0);
    expect(fuzzyScore('new per', 'New person')).toBeGreaterThan(0);
  });
  it('matches keywords a little below the title', () => {
    expect(bestScore('delete', 'Trash', ['deleted', 'restore'])).toBeGreaterThan(0);
    expect(bestScore('trash', 'Trash', ['deleted'])).toBeGreaterThan(
      bestScore('deleted', 'Trash', ['deleted']),
    );
  });
});

describe('shortcuts', () => {
  const ev = (key: string, mods: Partial<{ meta: boolean; ctrl: boolean; shift: boolean }> = {}) =>
    eventStep({
      key,
      metaKey: !!mods.meta,
      ctrlKey: !!mods.ctrl,
      shiftKey: !!mods.shift,
      altKey: false,
    });

  it('matches sequences step by step', () => {
    const gp = parseShortcut('g p');
    expect(matchSequence([ev('g')], gp)).toBe('partial');
    expect(matchSequence([ev('g'), ev('p')], gp)).toBe('full');
    expect(matchSequence([ev('g'), ev('c')], gp)).toBe('none');
  });
  it('treats ⌘ and Ctrl alike, and ? as itself', () => {
    const k = parseShortcut('mod+k');
    expect(matchSequence([ev('k', { meta: true })], k)).toBe('full');
    expect(matchSequence([ev('k', { ctrl: true })], k)).toBe('full');
    expect(matchSequence([ev('k')], k)).toBe('none');
    expect(matchSequence([ev('?', { shift: true })], parseShortcut('?'))).toBe('full');
    expect(matchSequence([ev('S', { shift: true })], parseShortcut('s'))).toBe('none');
  });
  it('labels keys for the help screen', () => {
    expect(shortcutLabel('mod+k', true)).toEqual([['⌘', 'K']]);
    expect(shortcutLabel('mod+k', false)).toEqual([['Ctrl', 'K']]);
    expect(shortcutLabel('g p', true)).toEqual([['G'], ['P']]);
  });
});

describe('people query', () => {
  it('keeps known keys in a stable order and drops the rest', () => {
    expect(cleanPeopleQuery('sort=due&city=Austin&junk=1&q=')).toBe('city=Austin&sort=due');
    expect(cleanPeopleQuery('/people?starred=1')).toBe('starred=1');
    expect(cleanPeopleQuery({ tag: 'tag_1', page: '2', q: ['a'] })).toBe('tag=tag_1');
  });
  it('knows when a query actually filters', () => {
    expect(isFiltered(parsePeopleQuery('sort=recent'))).toBe(false);
    expect(isFiltered(parsePeopleQuery('health=due'))).toBe(true);
  });
});

describe('smart lists', () => {
  it('saves, renames, deletes and restores in place', () => {
    expect(lists.allSmartLists(db).every((l) => l.builtIn)).toBe(true);
    const a = lists.saveSmartList(db, { name: 'Austin', query: 'city=Austin&bogus=1' });
    const b = lists.saveSmartList(db, { name: 'Starred', query: '?starred=1&sort=recent' });
    expect(a.query).toBe('city=Austin');
    expect(lists.savedSmartLists(db).map((l) => l.name)).toEqual(['Austin', 'Starred']);

    // Same name updates rather than duplicating.
    lists.saveSmartList(db, { name: 'austin', query: 'city=Austin&starred=1' });
    expect(lists.savedSmartLists(db)).toHaveLength(2);
    expect(lists.savedSmartLists(db)[0]!.query).toBe('city=Austin&starred=1');

    lists.renameSmartList(db, b.id, 'Faves');
    const removed = lists.deleteSmartList(db, a.id)!;
    expect(lists.savedSmartLists(db).map((l) => l.name)).toEqual(['Faves']);
    lists.restoreSmartList(db, removed.list, removed.index);
    expect(lists.savedSmartLists(db).map((l) => l.name)).toEqual(['Austin', 'Faves']);
  });
  it('refuses a list with no name or no filter', () => {
    expect(() => lists.saveSmartList(db, { name: ' ', query: 'city=X' })).toThrow(m.InputError);
    expect(() => lists.saveSmartList(db, { name: 'All', query: 'nope=1' })).toThrow(m.InputError);
  });
});

describe('trash', () => {
  it('trashes and restores a person, hiding them from search meanwhile', () => {
    const id = m.createPerson(db, { firstName: 'Ada', lastName: 'Lovelace' });
    trash.moveToTrash(db, 'person', id);
    expect(searchIndex(db, 'ada')).toHaveLength(0);
    expect(trash.listTrash(db).map((i) => i.title)).toEqual(['Ada Lovelace']);
    expect(trash.trashCount(db)).toBe(1);
    trash.restoreFromTrash(db, 'person', id);
    expect(searchIndex(db, 'ada')).toHaveLength(1);
    expect(trash.trashCount(db)).toBe(0);
  });

  it('restoring a touch brings back last-touch', () => {
    const id = m.createPerson(db, { firstName: 'Grace' });
    const t = m.logTouch(db, { personIds: [id], kind: 'call' });
    expect(person(id)!.lastTouchAt).not.toBeNull();
    m.deleteTouch(db, t);
    expect(person(id)!.lastTouchAt).toBeNull();
    expect(trash.listTrash(db)[0]).toMatchObject({ kind: 'touch', title: 'Call with Grace' });
    trash.restoreFromTrash(db, 'touch', t);
    expect(person(id)!.lastTouchAt).not.toBeNull();
  });

  it('purges only what is in the trash, and cleans up orphaned touches', () => {
    const a = m.createPerson(db, { firstName: 'Alan', email: 'alan@example.com' });
    const b = m.createPerson(db, { firstName: 'Barbara' });
    const solo = m.logTouch(db, { personIds: [a], kind: 'meet' });
    const shared = m.logTouch(db, { personIds: [a, b], kind: 'meet' });

    trash.purge(db, 'person', a); // not in the trash: nothing happens
    expect(person(a)).toBeDefined();

    trash.moveToTrash(db, 'person', a);
    trash.purge(db, 'person', a);
    expect(person(a)).toBeUndefined();
    expect(db.select().from(contactMethods).all()).toHaveLength(0);
    const left = db
      .select({ id: touches.id })
      .from(touches)
      .all()
      .map((r) => r.id);
    expect(left).toEqual([shared]);
    expect(left).not.toContain(solo);
  });

  it('empties everything, or only what is old enough', () => {
    const p = m.createPerson(db, { firstName: 'Old' });
    const n = m.createNote(db, { body: 'hello', personId: p });
    trash.moveToTrash(db, 'note', n);
    trash.moveToTrash(db, 'person', p);
    expect(trash.emptyTrash(db, 30)).toBe(0);
    expect(trash.emptyTrash(db)).toBe(2);
    expect(db.select().from(notes).all()).toHaveLength(0);
    expect(trash.listTrash(db)).toHaveLength(0);
  });
});

describe('detail rows', () => {
  it('puts a removed row back exactly', () => {
    const id = m.createPerson(db, { firstName: 'Kat', email: 'kat@example.com' });
    const row = db.select().from(contactMethods).get()!;
    const snap = removeDetail(db, 'contact', row.id)!;
    expect(db.select().from(contactMethods).all()).toHaveLength(0);
    expect(searchIndex(db, 'kat@example.com')).toHaveLength(0);
    restoreDetail(db, snap);
    expect(db.select().from(contactMethods).get()).toEqual(row);
    expect(searchIndex(db, 'kat@example.com').map((h) => h.id)).toEqual([id]);
    expect(removeDetail(db, 'contact', 'nope')).toBeNull();
  });
});

describe('menu', () => {
  it('gives every section its own shortcut and a known group', () => {
    const keys = NAV_ITEMS.flatMap((n) => n.shortcut ?? []);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    const groups = NAV_GROUPS.map((g) => g.id);
    expect(NAV_ITEMS.filter((n) => !groups.includes(n.group))).toEqual([]);
  });
  it('keeps known sections once each, and falls back to the default', () => {
    expect(cleanMenu(['/network', '/gone', '/network', 7, '/'])).toEqual(['/network', '/']);
    expect(cleanMenu([])).toEqual(DEFAULT_MENU);
    expect(cleanMenu('nope')).toEqual(DEFAULT_MENU);
    expect(cleanMenu(NAV_ITEMS.map((n) => n.href))).toHaveLength(MAX_PINNED);
  });
  it('moves an entry without losing any', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, -5)).toEqual(['c', 'a', 'b']);
  });
  it('is remembered', () => {
    expect(menuSetting(db)).toEqual(DEFAULT_MENU);
    saveMenu(db, ['/plan', '/']);
    expect(menuSetting(db)).toEqual(['/plan', '/']);
  });
});
