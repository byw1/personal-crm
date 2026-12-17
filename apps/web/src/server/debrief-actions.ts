'use server';

import { revalidatePath } from 'next/cache';
import { todayIn } from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import { rememberUndo, type UndoResult } from './undo';
import { InputError } from './model/mutations';
import {
  dismissMeeting,
  draftDebrief,
  logMeetingNow,
  saveDebrief,
  undoDebrief,
  type DebriefDraft,
  type DebriefInput,
  type DebriefResult,
  type DebriefSave,
} from './model/debrief';
import { reopenSuggestion } from './model/sync';
import { AiError } from './ai/client';
import { aiDebrief } from './ai/debrief';
import { completerFor } from './ai/runtime';
import { aiReady } from './ai/settings';

/**
 * Server actions for /debrief: read a debrief or transcript into a draft,
 * save the reviewed draft, and the one-tap answers to "How did it go?".
 */

export type DraftResult = { ok: true; draft: DebriefDraft } | { ok: false; error: string };

const PATHS = ['/', '/debrief', '/suggestions', '/people'];

function refresh(personIds: string[] = []) {
  for (const p of PATHS) revalidatePath(p);
  for (const id of personIds) revalidatePath(`/people/${id}`);
}

/**
 * Read the text into a draft. With AI assist on (and its Debriefs switch),
 * Claude sorts it; if Claude can't be reached the built-in rules do, and the
 * draft says why.
 */
export async function draftDebriefAction(input: DebriefInput): Promise<DraftResult> {
  await requireUser();
  const d = db();
  const today = todayIn();
  try {
    const mode = input.mode === 'transcript' ? 'transcript' : 'voice';
    const clean: DebriefInput = {
      mode,
      text: String(input.text ?? ''),
      personIds: Array.isArray(input.personIds) ? input.personIds.map(String).slice(0, 50) : [],
      meetingId: input.meetingId ? String(input.meetingId) : null,
      title: input.title ? String(input.title).slice(0, 200) : null,
      day: input.day ? String(input.day) : null,
    };
    if (clean.text.trim() && aiReady(d, 'debrief')) {
      // Names of people already known to be there help Claude match them; nothing else is sent.
      const known = draftDebrief(d, { ...clean, text: '' }, { today }).people.map(
        (p) => p.candidates[0]?.name ?? p.text,
      );
      try {
        const ai = await aiDebrief(completerFor('debrief'), {
          mode,
          text: clean.text,
          today,
          title: clean.title,
          knownNames: known,
        });
        return { ok: true, draft: draftDebrief(d, clean, { ai, today }) };
      } catch (err) {
        if (!(err instanceof AiError)) console.error('[crm] AI debrief failed:', err);
        const note = err instanceof AiError ? err.message : 'Claude couldn’t read it.';
        return { ok: true, draft: draftDebrief(d, clean, { aiNote: note, today }) };
      }
    }
    return { ok: true, draft: draftDebrief(d, clean, { today }) };
  } catch (err) {
    if (err instanceof InputError) return { ok: false, error: err.message };
    console.error('[crm] debrief draft failed:', err);
    return { ok: false, error: 'Something went wrong reading that. Try again.' };
  }
}

export type SaveResult =
  | { ok: true; message: string; undo: string | null; people: { id: string; name: string }[] }
  | { ok: false; error: string };

function summary(r: DebriefResult): string {
  const parts = [
    r.touchCreated ? 'logged the touch' : null,
    r.noteIds.length ? `${r.noteIds.length} note${r.noteIds.length === 1 ? '' : 's'}` : null,
    r.talkingPointIds.length
      ? `${r.talkingPointIds.length} talking point${r.talkingPointIds.length === 1 ? '' : 's'}`
      : null,
    r.reminderIds.length
      ? `${r.reminderIds.length} reminder${r.reminderIds.length === 1 ? '' : 's'}`
      : null,
    r.created.length
      ? `added ${r.created.length} ${r.created.length === 1 ? 'person' : 'people'}`
      : null,
  ].filter(Boolean);
  const text = parts.join(', ');
  return text ? `Saved: ${text}.` : 'Saved.';
}

export async function saveDebriefAction(input: DebriefSave): Promise<SaveResult> {
  await requireUser();
  try {
    const r = saveDebrief(db(), input);
    refresh(r.people.map((p) => p.id));
    return {
      ok: true,
      message: summary(r),
      people: r.people,
      undo: rememberUndo(
        () => undoDebrief(db(), r),
        [...PATHS, ...r.people.map((p) => `/people/${p.id}`)],
      ),
    };
  } catch (err) {
    if (err instanceof InputError) return { ok: false, error: err.message };
    console.error('[crm] debrief save failed:', err);
    return { ok: false, error: 'Something went wrong saving that. Try again.' };
  }
}

/** "Log it": the meeting happened, nothing more to say. */
export async function logMeetingAction(id: string): Promise<UndoResult> {
  await requireUser();
  try {
    const r = logMeetingNow(db(), id);
    refresh(r.people.map((p) => p.id));
    return {
      message: `Logged with ${r.people.map((p) => p.name).join(', ')}.`,
      undo: rememberUndo(() => undoDebrief(db(), r), PATHS),
    };
  } catch (err) {
    if (err instanceof InputError) return { message: err.message, undo: null };
    throw err;
  }
}

/** "Didn't happen" (or "not worth keeping" for meeting notes). */
export async function dismissMeetingAction(id: string): Promise<UndoResult> {
  await requireUser();
  const done = dismissMeeting(db(), id);
  refresh();
  return {
    message: done ? 'Dismissed.' : 'Already done.',
    undo: done ? rememberUndo(() => reopenSuggestion(db(), id), PATHS) : null,
  };
}
