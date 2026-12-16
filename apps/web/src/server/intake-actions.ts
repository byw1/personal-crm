'use server';

import { revalidatePath } from 'next/cache';
import { todayIn } from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import * as intake from './model/intake';
import { moveToTrash, restoreFromTrash } from './model/trash';
import { rememberUndo, type UndoResult } from './undo';
import { AiError } from './ai/client';
import { completerFor } from './ai/runtime';
import { scanContact, type ScanReading } from './ai/scan';
import { draftCheckIn } from './ai/features';

/**
 * Server actions for scanning, event mode and follow-up sequences. Nothing
 * here sends a message: drafts come back to the page for you to send.
 */

export type IntakeResult<T> = { ok: true; value: T } | { ok: false; error: string };

async function attempt<T>(fn: () => Promise<T> | T): Promise<IntakeResult<T>> {
  await requireUser();
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof AiError || err instanceof m.InputError) {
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

// ─── Scan ─────────────────────────────────────────────────────────────────────

/** Read a photo (a data: URL) with Claude. Needs Settings → AI → Scan on. */
export async function scanImageAction(dataUrl: string): Promise<IntakeResult<ScanReading>> {
  return attempt(() => scanContact(completerFor('scan'), dataUrl));
}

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

const STEP_ABOUT: Record<string, string> = {
  thanks:
    'a short thank-you after meeting them for the first time recently, saying it was good to meet and you’d like to stay in touch',
  checkin: 'a friendly check-in a few weeks after first meeting them',
  coffee: 'asking if they’d like to grab coffee in the next couple of weeks',
};

/** A Claude-written draft for a step (Settings → AI → Check-in texts). */
export async function aiFollowUpDraftAction(reminderId: string): Promise<IntakeResult<string>> {
  return attempt(() => {
    const step = intake.stepOf(db(), reminderId);
    if (!step) throw new m.InputError('That follow-up isn’t there any more.');
    return draftCheckIn(db(), completerFor('draft'), step.personId, todayIn(), {
      tone: 'warm',
      about: STEP_ABOUT[step.step],
    });
  });
}
