'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import { linkPhotosPerson, photosPeople, resetPhotosLink, setPhotosMe } from './model/photos';

/**
 * The Photos page (`/settings/photos`): link a face from Apple Photos to a
 * person, add them as someone new, say which face is you. Form actions, so
 * they work before JavaScript loads.
 */

export type PhotosActionState = { error?: string; ok?: string } | undefined;

const field = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === 'string' ? v.trim() : '';
};

function refresh(personId?: string | null) {
  revalidatePath('/settings/photos');
  if (personId) revalidatePath(`/people/${personId}`);
}

async function attempt(fn: () => string | undefined): Promise<PhotosActionState> {
  await requireUser();
  try {
    return { ok: fn() };
  } catch (err) {
    if (err instanceof m.InputError) return { error: err.message };
    throw err;
  }
}

/** Link to the picked person, or "not anyone here" with personId empty and none=1. */
export async function linkPhotosAction(
  _prev: PhotosActionState,
  form: FormData,
): Promise<PhotosActionState> {
  return attempt(() => {
    const photosId = field(form, 'photosId');
    const personId = field(form, 'personId') || null;
    if (!personId && field(form, 'none') !== '1') throw new m.InputError('Pick someone first.');
    linkPhotosPerson(db(), photosId, personId);
    refresh(personId);
    return personId ? 'Linked.' : 'Left out.';
  });
}

export async function resetPhotosLinkAction(form: FormData): Promise<void> {
  await requireUser();
  resetPhotosLink(db(), field(form, 'photosId'));
  refresh();
}

/** Add the face's name as a new person and link them. */
export async function addFromPhotosAction(form: FormData): Promise<void> {
  await requireUser();
  const d = db();
  const photosId = field(form, 'photosId');
  const face = photosPeople(d).find((p) => p.id === photosId);
  if (!face || face.personId) return;
  const [first, ...rest] = face.name.split(' ');
  const id = m.createPerson(d, {
    firstName: first || face.name,
    lastName: rest.join(' ') || null,
    source: 'photos',
  });
  linkPhotosPerson(d, photosId, id);
  refresh(id);
  revalidatePath('/people');
}

export async function setPhotosMeAction(form: FormData): Promise<void> {
  await requireUser();
  setPhotosMe(db(), field(form, 'photosId') || null);
  refresh();
}
