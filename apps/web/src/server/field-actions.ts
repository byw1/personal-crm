'use server';

import { revalidatePath } from 'next/cache';
import { type Database } from '@crm/db';
import { parseOptions } from '@crm/core/shared';
import type { ActionState } from './actions';
import { db } from './db';
import * as fields from './model/fields';
import { InputError } from './model/mutations';
import { moveToTrash } from './model/trash';
import { requireUser } from './session';
import { rememberUndo, type UndoResult } from './undo';

/** Custom fields: filling them in on a person's page, and Settings → Fields. */

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function attempt(form: FormData, fn: () => void): ActionState {
  try {
    fn();
    return { ok: true };
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    const values = [...form.entries()].filter(
      (e): e is [string, string] => typeof e[1] === 'string',
    );
    return { error: err.message, values: Object.fromEntries(values) };
  }
}

const refreshPeople = () => {
  revalidatePath('/people/[id]', 'page');
  revalidatePath('/settings/fields');
};

/** Fill in one field for someone, making the field first when it's a new one. */
export async function setPersonFieldAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requireUser();
  const personId = str(form, 'personId');
  const res = attempt(form, () => {
    const value = str(form, 'value');
    if (!value) throw new InputError('Fill in something first.');
    // Together, so a value that doesn't fit never leaves an empty new field behind.
    db().transaction((tx) => {
      const t = tx as unknown as Database;
      const fieldId =
        str(form, 'fieldId') ||
        fields.createField(t, {
          name: str(form, 'name'),
          kind: str(form, 'kind'),
          // For a list, what's being filled in is one of the choices.
          options: [...parseOptions(str(form, 'options')), value],
        });
      fields.setFieldValue(t, personId, fieldId, value);
    });
  });
  refreshPeople();
  return res;
}

export async function clearPersonField(personId: string, fieldId: string): Promise<UndoResult> {
  await requireUser();
  const before = fields.fieldValuesFor(db(), [personId]).get(personId)?.get(fieldId) ?? null;
  fields.setFieldValue(db(), personId, fieldId, null);
  refreshPeople();
  return {
    message: 'Removed.',
    undo: before
      ? rememberUndo(
          () => fields.setFieldValue(db(), personId, fieldId, before),
          [`/people/${personId}`],
        )
      : null,
  };
}

export async function saveFieldAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser();
  const id = str(form, 'id');
  const input = {
    name: str(form, 'name'),
    kind: str(form, 'kind'),
    options: parseOptions(str(form, 'options')),
  };
  const res = attempt(form, () => {
    if (id) fields.updateField(db(), id, input);
    else fields.createField(db(), input);
  });
  refreshPeople();
  return res;
}

export async function moveFieldAction(id: string, by: -1 | 1): Promise<void> {
  await requireUser();
  fields.moveField(db(), id, by === 1 ? 1 : -1);
  refreshPeople();
}

export async function trashFieldAction(id: string): Promise<UndoResult> {
  await requireUser();
  moveToTrash(db(), 'field', id);
  refreshPeople();
  revalidatePath('/trash');
  return {
    message: 'Field moved to the trash, with what you filled in.',
    undo: rememberUndo(() => fields.restoreField(db(), id), ['/settings/fields', '/trash']),
  };
}
