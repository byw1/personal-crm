'use server';

import { revalidatePath } from 'next/cache';
import { addDays, parseDay, todayIn } from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import { addTrip, removeTrip, setHomeCity } from './model/network-trips';
import { rememberUndo, type UndoResult } from './undo';

/**
 * Server actions for the Network screens. Each checks the session and
 * returns `{ ok }` or `{ error }` for the form to show.
 */
export type NetworkActionState = { ok?: boolean; error?: string; message?: string } | undefined;

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

async function attempt(fn: () => string | void): Promise<NetworkActionState> {
  await requireUser();
  try {
    const message = fn();
    return { ok: true, message: message || undefined };
  } catch (err) {
    if (err instanceof m.InputError) return { error: err.message };
    throw err;
  }
}

export async function addTripAction(
  _prev: NetworkActionState,
  form: FormData,
): Promise<NetworkActionState> {
  const res = await attempt(() => {
    addTrip(db(), {
      city: str(form, 'city'),
      startOn: str(form, 'startOn'),
      endOn: str(form, 'endOn') || null,
    });
    return 'Trip saved.';
  });
  revalidatePath('/network/places');
  revalidatePath('/');
  return res;
}

export async function removeTripAction(id: string): Promise<UndoResult> {
  await requireUser();
  const restore = removeTrip(db(), id);
  revalidatePath('/network/places');
  revalidatePath('/');
  return { message: 'Trip removed.', undo: rememberUndo(restore, ['/network/places', '/']) };
}

export async function setHomeCityAction(
  _prev: NetworkActionState,
  form: FormData,
): Promise<NetworkActionState> {
  const res = await attempt(() => {
    setHomeCity(db(), str(form, 'home') || null);
    return 'Home city saved.';
  });
  revalidatePath('/network/places');
  return res;
}

/** "We got together": one touch with everyone, logged now. */
export async function logGatheringAction(
  personIds: string[],
  what: string,
): Promise<NetworkActionState> {
  const ids = [...new Set(personIds.filter((x) => typeof x === 'string' && x.startsWith('per_')))];
  const res = await attempt(() => {
    if (ids.length === 0) throw new m.InputError('Pick who came.');
    if (ids.length > 40) throw new m.InputError('That’s more than 40 people.');
    const label = what.trim().slice(0, 40) || 'Get-together';
    m.logTouch(db(), {
      personIds: ids,
      kind: 'meet',
      body: label.charAt(0).toUpperCase() + label.slice(1),
    });
    return `Logged for ${ids.length} ${ids.length === 1 ? 'person' : 'people'}.`;
  });
  for (const id of ids) revalidatePath(`/people/${id}`);
  revalidatePath('/');
  revalidatePath('/network/gather');
  return res;
}

/** "Remind me to get it": a reminder a few days before the date. */
export async function giftReminderAction(
  personId: string,
  title: string,
  dateOn: string,
): Promise<NetworkActionState> {
  const res = await attempt(() => {
    if (!personId.startsWith('per_')) throw new m.InputError('Pick someone.');
    if (!parseDay(dateOn)) throw new m.InputError('Pick a day.');
    const today = todayIn();
    let due = addDays(dateOn, -3);
    if (due < today) due = today;
    m.addReminder(db(), { personId, title: title.slice(0, 200), dueOn: due });
    return 'Reminder added.';
  });
  revalidatePath('/network/occasions');
  revalidatePath(`/people/${personId}`);
  revalidatePath('/');
  return res;
}
