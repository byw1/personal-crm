'use server';

import { revalidatePath } from 'next/cache';
import type { ActionState } from './actions';
import { db } from './db';
import { requireUser } from './session';
import { rememberUndo, type UndoResult } from './undo';
import * as m from './model/mutations';
import {
  acceptSuggestion,
  dismissSuggestion,
  pendingSuggestions,
  reopenSuggestion,
  resolveAll,
  saveSyncSettings,
  type SuggestionKind,
} from './model/sync';
import { undoJobChange } from './model/job-radar';

/**
 * The review queue for Apple Contacts and calendar suggestions
 * (`/suggestions`). Each action returns an `UndoResult` for the toast.
 */

const PATHS = ['/suggestions', '/', '/people'];
const refresh = (personId?: string) => {
  for (const p of PATHS) revalidatePath(p);
  if (personId) revalidatePath(`/people/${personId}`);
};

function failed(err: unknown): UndoResult {
  if (err instanceof m.InputError) return { message: err.message, undo: null };
  throw err;
}

export async function acceptSuggestionAction(
  id: string,
  personIds?: string[],
  opts: { congrats?: boolean } = {},
): Promise<UndoResult> {
  await requireUser();
  const d = db();
  const kind = pendingSuggestions(d).find((s) => s.id === id)?.kind;
  try {
    const res = acceptSuggestion(d, id, { personIds, congrats: opts.congrats });
    refresh(res?.personId);
    if (!res) return { message: 'Already done.', undo: null };
    if (res.jobChange) {
      const applied = res.jobChange;
      return {
        message: applied.talkingPointId
          ? 'Updated their job, and added a congrats to talk about next time.'
          : 'Updated their job.',
        undo: rememberUndo(() => {
          undoJobChange(db(), applied);
          reopenSuggestion(db(), id);
        }, [...PATHS, `/people/${applied.personId}`]),
      };
    }
    if (res.touchId) {
      const touchId = res.touchId;
      return {
        message: 'Logged the meeting.',
        undo: rememberUndo(() => {
          m.deleteTouch(db(), touchId);
          reopenSuggestion(db(), id);
        }, PATHS),
      };
    }
    return {
      message: kind === 'contact_new' ? 'Added.' : 'Filled in.',
      undo: null,
    };
  } catch (err) {
    return failed(err);
  }
}

export async function dismissSuggestionAction(id: string): Promise<UndoResult> {
  await requireUser();
  dismissSuggestion(db(), id);
  refresh();
  return { message: 'Dismissed.', undo: rememberUndo(() => reopenSuggestion(db(), id), PATHS) };
}

export async function resolveAllAction(
  kind: SuggestionKind,
  action: 'accept' | 'dismiss',
): Promise<UndoResult> {
  await requireUser();
  const { ids, failed: bad } = resolveAll(db(), kind, action);
  refresh();
  const n = ids.length;
  const noun =
    kind === 'meeting'
      ? `meeting${n === 1 ? '' : 's'}`
      : kind === 'transcript'
        ? `meeting note${n === 1 ? '' : 's'}`
        : kind === 'job_change'
          ? `job${n === 1 ? '' : 's'}`
          : kind === 'contact_new'
            ? `${n === 1 ? 'person' : 'people'}`
            : `${n === 1 ? 'person' : 'people'}`;
  const verb =
    action === 'dismiss'
      ? 'Dismissed'
      : kind === 'meeting'
        ? 'Logged'
        : kind === 'job_change'
          ? 'Updated'
          : kind === 'contact_new'
            ? 'Added'
            : 'Filled in';
  return {
    message: `${verb} ${n} ${noun}${bad ? ` (${bad} skipped)` : ''}.`,
    undo:
      action === 'dismiss' && n
        ? rememberUndo(() => {
            for (const id of ids) reopenSuggestion(db(), id);
          }, PATHS)
        : null,
  };
}

export async function saveSyncSettingsAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireUser();
  try {
    saveSyncSettings(db(), {
      autoLogMeetings: form.get('autoLogMeetings') === 'on',
      maxAttendees: Number(form.get('maxAttendees')),
    });
  } catch (err) {
    if (err instanceof m.InputError) return { error: err.message };
    throw err;
  }
  revalidatePath('/suggestions');
  return { ok: true };
}
