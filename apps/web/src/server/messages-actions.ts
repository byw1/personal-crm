'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { requireUser } from './session';
import { rememberUndo, type UndoResult } from './undo';
import { dismissWaiting, finishCapture, restoreWaiting } from './model/messages';
import { applyCircleMoves, restoreCircles } from './model/circle-suggest';

/** Waiting on you, circle suggestions, and texts to yourself. */

const WAITING_PATHS = ['/', '/waiting'];

export async function dismissWaitingAction(personId: string): Promise<UndoResult> {
  await requireUser();
  const before = dismissWaiting(db(), String(personId));
  for (const p of WAITING_PATHS) revalidatePath(p);
  return {
    message: 'Marked done.',
    undo: before.length ? rememberUndo(() => restoreWaiting(db(), before), WAITING_PATHS) : null,
  };
}

const CIRCLE_PATHS = ['/circles', '/circles/suggest', '/people', '/'];

export async function applyCirclesAction(
  moves: { personId: string; circleId: string }[],
): Promise<UndoResult> {
  await requireUser();
  if (!Array.isArray(moves) || moves.length === 0)
    return { message: 'Pick someone to move first.', undo: null };
  const clean = moves
    .filter((m) => m && typeof m.personId === 'string' && typeof m.circleId === 'string')
    .slice(0, 5000);
  const before = applyCircleMoves(db(), clean);
  for (const p of CIRCLE_PATHS) revalidatePath(p);
  const n = before.length;
  return {
    message: `Moved ${n} ${n === 1 ? 'person' : 'people'}.`,
    undo: n ? rememberUndo(() => restoreCircles(db(), before), CIRCLE_PATHS) : null,
  };
}

/** A note you texted yourself was saved from the capture box: take it off the list. */
export async function finishCaptureAction(id: string, touchId: string | null): Promise<UndoResult> {
  await requireUser();
  finishCapture(db(), String(id), { touchId: typeof touchId === 'string' ? touchId : null });
  revalidatePath('/suggestions');
  revalidatePath('/');
  return { message: 'Saved.', undo: null };
}
