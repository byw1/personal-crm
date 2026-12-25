'use server';

import { revalidatePath } from 'next/cache';
import { todayIn } from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import * as intake from './model/intake';
import { moveToTrash, restoreFromTrash } from './model/trash';
import { rememberUndo, type UndoResult } from './undo';

/**
 * Server actions for event mode and follow-up sequences. Nothing
 * here sends a message: drafts come back to the page for you to send.
 */

export type IntakeResult<T> = { ok: true; value: T } | { ok: false; error: string };

async function attempt<T>(fn: () => Promise<T> | T): Promise<IntakeResult<T>> {
  await requireUser();
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof m.InputError) {
      return { ok: false, error: err.message };
    }
    console.error('[crm] intake action failed:', err);
    return { ok: false, error: 'Something went wrong. Try again.' };
  }
}

const refreshIntake = () => {
  revalidatePath('/');
  revalidatePath('/events');
  revalidatePath('/follow-ups');
  revalidatePath('/people');
};

// ─── Events ───────────────────────────────────────────────────────────────────

export async function startEventAction(
  name: string,
  followUps: boolean,
): Promise<IntakeResult<{ id: string }>> {
  const res = await attempt(() => ({
    id: intake.startEvent(db(), { name, today: todayIn(), followUps }).id,
  }));
  refreshIntake();
  return res;
}

export async function endEventAction(id: string): Promise<void> {
  await requireUser();
  intake.endEvent(db(), id);
  refreshIntake();
}

export async function resumeEventAction(id: string): Promise<void> {
  await requireUser();
  intake.resumeEvent(db(), id);
  refreshIntake();
}

export async function addEventPersonAction(
  eventId: string,
  input: intake.EventPersonInput,
): Promise<IntakeResult<{ id: string; followUps: number }>> {
  const res = await attempt(() => intake.addEventPerson(db(), eventId, input, todayIn()));
  refreshIntake();
  return res;
}

/** Undo an add in event mode: the person (and their follow-ups) go to the trash. */
export async function removeEventPersonAction(personId: string): Promise<UndoResult> {
  await requireUser();
  moveToTrash(db(), 'person', personId);
  refreshIntake();
  revalidatePath('/trash');
  return {
    message: 'Moved to the trash.',
    undo: rememberUndo(
      () => restoreFromTrash(db(), 'person', personId),
      ['/events', '/follow-ups', '/people', '/trash', '/'],
    ),
  };
}

// ─── Follow-ups ───────────────────────────────────────────────────────────────

export async function startFollowUpsAction(personId: string): Promise<IntakeResult<number>> {
  const res = await attempt(() => intake.startFollowUps(db(), personId, todayIn()));
  revalidatePath(`/people/${personId}`);
  refreshIntake();
  return res;
}

export async function stopFollowUpsAction(personId: string): Promise<IntakeResult<number>> {
  const res = await attempt(() => intake.stopFollowUps(db(), personId));
  revalidatePath(`/people/${personId}`);
  refreshIntake();
  return res;
}

/**
 * Tick a step off. `sent` logs the message you sent as a touch; null just
 * marks it done (skipped).
 */
export async function completeFollowUpAction(
  reminderId: string,
  sent: { kind: 'text' | 'email'; body: string } | null,
): Promise<IntakeResult<null>> {
  const res = await attempt(() => {
    const step = intake.stepOf(db(), reminderId);
    intake.completeFollowUp(db(), reminderId, todayIn(), sent);
    if (step) revalidatePath(`/people/${step.personId}`);
    return null;
  });
  refreshIntake();
  return res;
}
