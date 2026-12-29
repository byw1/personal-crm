'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { moveToTrash, restoreFromTrash } from './model/trash';
import { requireUser } from './session';
import { rememberUndo, type UndoResult } from './undo';

/** Uploads go through /api/files; this is the rest. */

export async function trashFileAction(id: string): Promise<UndoResult> {
  await requireUser();
  moveToTrash(db(), 'file', id);
  revalidatePath('/', 'layout');
  return {
    message: 'File moved to the trash.',
    undo: rememberUndo(() => restoreFromTrash(db(), 'file', id), ['/trash']),
  };
}
