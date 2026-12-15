'use server';

import { revalidatePath } from 'next/cache';
import { setSetting } from '@crm/db';
import { db } from './db';
import { requireUser } from './session';
import { InputError } from './model/mutations';
import { loadSampleWorkspace, removeSampleWorkspace } from './model/sample';
import { ONBOARDING } from './model/onboarding';

/** Server actions for first-run help: the sample people, the tour, the welcome card. */

type Outcome = { ok: true; count: number } | { ok: false; error: string };

export async function loadSampleAction(): Promise<Outcome> {
  await requireUser();
  try {
    const count = loadSampleWorkspace(db());
    revalidatePath('/', 'layout');
    return { ok: true, count };
  } catch (e) {
    if (e instanceof InputError) return { ok: false, error: e.message };
    throw e;
  }
}

export async function removeSampleAction(): Promise<Outcome> {
  await requireUser();
  const count = removeSampleWorkspace(db());
  revalidatePath('/', 'layout');
  return { ok: true, count };
}

export async function finishTourAction(): Promise<void> {
  await requireUser();
  setSetting(db(), ONBOARDING.tourDone, Date.now());
}

export async function dismissWelcomeAction(): Promise<void> {
  await requireUser();
  setSetting(db(), ONBOARDING.welcomeDismissed, Date.now());
  revalidatePath('/');
}
