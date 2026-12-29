'use server';

import { revalidatePath } from 'next/cache';
import { db } from './db';
import { runJob } from './jobs/host';
import { requireUser } from './session';
import { saveRegion, type RegionChoice } from './model/region';

/** Settings → Region & display. The page reloads after, so every date is redrawn. */
export async function saveRegionAction(
  choice: RegionChoice,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireUser();
  if (!saveRegion(db(), choice)) return { ok: false, error: 'Pick a country from the list.' };
  await runJob('region');
  revalidatePath('/', 'layout');
  return { ok: true };
}
