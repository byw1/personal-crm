'use server';

import { revalidatePath } from 'next/cache';
import { searchIndex } from '@crm/db';
import { db } from './db';
import { filterFromQuery, pagePeople } from './people';
import { parsePeopleQuery } from '@/lib/people-query';
import { requireUser } from './session';
import * as m from './model/mutations';
import {
  emptyTrash,
  moveToTrash,
  purge,
  restoreFromTrash,
  TRASH_KINDS,
  type TrashKind,
} from './model/trash';
import {
  deleteSmartList,
  renameSmartList,
  restoreSmartList,
  saveSmartList,
} from './model/smart-lists';
import { saveMenu } from './model/menu';
import { rememberUndo, runUndo, type UndoResult } from './undo';
import type { ActionState } from './actions';

/**
 * Actions behind the app shell: Undo, the trash, smart lists, and the
 * command palette's search and quick add.
 */

/** Run an undo token from a toast. Returns false if it had expired. */
export async function undoAction(token: string): Promise<boolean> {
  await requireUser();
  const paths = await runUndo(token);
  if (!paths) return false;
  for (const p of paths) revalidatePath(p);
  revalidatePath('/', 'layout');
  return true;
}

// ─── Trash ────────────────────────────────────────────────────────────────────

const kindOf = (k: string): TrashKind => {
  if (!TRASH_KINDS.includes(k as TrashKind)) throw new Error(`Unknown trash kind ${k}`);
  return k as TrashKind;
};

export async function restoreItem(kind: string, id: string): Promise<UndoResult> {
  await requireUser();
  const k = kindOf(kind);
  restoreFromTrash(db(), k, id);
  revalidatePath('/', 'layout');
  return {
    message: 'Restored.',
    undo: rememberUndo(() => moveToTrash(db(), k, id), ['/trash']),
  };
}

/** Delete one thing for good. This is the only step with no undo. */
export async function purgeItem(kind: string, id: string): Promise<void> {
  await requireUser();
  purge(db(), kindOf(kind), id);
  revalidatePath('/trash');
}

export async function emptyTrashAction(): Promise<void> {
  await requireUser();
  emptyTrash(db());
  revalidatePath('/', 'layout');
}

// ─── Smart lists ──────────────────────────────────────────────────────────────

export async function saveSmartListAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireUser();
  try {
    saveSmartList(db(), {
      name: String(form.get('name') ?? ''),
      query: String(form.get('query') ?? ''),
    });
  } catch (err) {
    if (err instanceof m.InputError) return { error: err.message };
    throw err;
  }
  revalidatePath('/people');
  revalidatePath('/lists');
  return { ok: true };
}

/** How many people a /people address matches, for the rules builder. */
export async function countPeopleAction(query: string): Promise<number> {
  await requireUser();
  return pagePeople(filterFromQuery(parsePeopleQuery(query)), { offset: 0, limit: 0 }).total;
}

export async function renameSmartListAction(id: string, name: string): Promise<ActionState> {
  await requireUser();
  try {
    renameSmartList(db(), id, name);
  } catch (err) {
    if (err instanceof m.InputError) return { error: err.message };
    throw err;
  }
  revalidatePath('/people');
  revalidatePath('/lists');
  return { ok: true };
}

export async function deleteSmartListAction(id: string): Promise<UndoResult> {
  await requireUser();
  const removed = deleteSmartList(db(), id);
  revalidatePath('/people');
  revalidatePath('/lists');
  return {
    message: removed ? `Deleted “${removed.list.name}”.` : 'Already deleted.',
    undo: removed
      ? rememberUndo(
          () => restoreSmartList(db(), removed.list, removed.index),
          ['/people', '/lists'],
        )
      : null,
  };
}

// ─── Command palette ──────────────────────────────────────────────────────────

export interface PaletteHit {
  kind: 'person' | 'company' | 'note';
  id: string;
  title: string;
  subtitle: string | null;
  href: string;
}

export async function paletteSearch(q: string): Promise<PaletteHit[]> {
  await requireUser();
  if (!q.trim()) return [];
  return searchIndex(db(), q, { limit: 12 }).map((h) => {
    // The snippet marks the match with [ ]; mentions are stored as @[Name](id).
    const plain = h.snippet
      ?.replace(/@\[([^\]\n]+)\]\([^)]+\)/g, '@$1')
      .replace(/\[|\]|\*\*/g, '')
      .trim();
    return {
      kind: h.kind,
      id: h.id,
      // Notes have no title of their own: show the matching text instead.
      title: h.kind === 'note' ? `Note: ${plain || 'untitled'}` : h.title,
      subtitle: h.kind !== 'note' && plain && plain !== h.title ? plain : null,
      href:
        h.kind === 'person'
          ? `/people/${h.id}`
          : h.kind === 'company'
            ? `/companies/${h.id}`
            : h.parentId?.startsWith('co_')
              ? `/companies/${h.parentId}`
              : `/people/${h.parentId}`,
    };
  });
}

/** "Add Jane Doe" from the palette: first word is the first name, the rest the last. */
export async function quickAddPerson(name: string): Promise<{ id?: string; error?: string }> {
  await requireUser();
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { error: 'Type a name first.' };
  try {
    const id = m.createPerson(db(), {
      firstName: words[0]!,
      lastName: words.slice(1).join(' ') || null,
    });
    revalidatePath('/people');
    return { id };
  } catch (err) {
    if (err instanceof m.InputError) return { error: err.message };
    throw err;
  }
}

// ─── Menu ─────────────────────────────────────────────────────────────────────

/** Save the pinned sections (Settings → Menu). Returns what was kept. */
export async function saveMenuAction(menu: string[]): Promise<string[]> {
  await requireUser();
  const saved = saveMenu(db(), menu);
  revalidatePath('/', 'layout');
  return saved;
}
