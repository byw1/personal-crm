'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { sql, tags } from '@crm/db';
import { IMPORT_FORMAT_LABELS, type ImportFormat, type ImportedContact } from '@crm/core';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import { planImportContacts, type ImportRow } from './model/imports';
import { createCaptureKey } from './capture';
import { noteSecurity } from './security-context';
import { radarFromImport } from './model/job-radar';

/**
 * Server actions for import, duplicates, bulk edit and capture setup. Each
 * checks the session and calls into model/; the files are parsed in the
 * browser (see @crm/core `parseContactsFile`) so only contacts travel here.
 */

const MAX_CONTACTS = 20_000;

export async function previewImportAction(contacts: ImportedContact[]): Promise<ImportRow[]> {
  await requireUser();
  if (contacts.length > MAX_CONTACTS)
    throw new Error('That file has too many contacts for one go.');
  return planImportContacts(db(), contacts);
}

export type ImportOutcome =
  | { ok: true; created: number; updated: number; tagId: string | null; jobChanges: number }
  | { ok: false; error: string };

export async function runImportAction(input: {
  format: ImportFormat;
  items: m.ImportItem[];
  tag: string | null;
  circleId: string | null;
}): Promise<ImportOutcome> {
  await requireUser();
  if (input.items.length === 0) return { ok: false, error: 'Pick at least one person to import.' };
  if (input.items.length > MAX_CONTACTS) return { ok: false, error: 'That’s too many for one go.' };
  if (!(input.format in IMPORT_FORMAT_LABELS)) return { ok: false, error: 'Unknown file type.' };
  try {
    const res = m.importContacts(db(), input.items, {
      source: `import:${input.format}`,
      tag: input.tag,
      circleId: input.circleId,
    });
    const tag = input.tag?.trim()
      ? db()
          .select({ id: tags.id })
          .from(tags)
          .where(sql`${tags.name} = ${input.tag.trim()} collate nocase`)
          .get()
      : null;
    // A LinkedIn export is current: anyone whose company there differs from
    // their job here may have moved (the job-change radar).
    const jobChanges =
      input.format === 'linkedin'
        ? radarFromImport(
            db(),
            input.items
              .filter((it) => it.mergeIntoId)
              .map((it) => ({
                personId: it.mergeIntoId!,
                company: it.contact.company,
                title: it.contact.title,
              })),
          )
        : 0;
    revalidatePath('/people');
    revalidatePath('/companies');
    if (jobChanges) revalidatePath('/suggestions');
    return {
      ok: true,
      created: res.created.length,
      updated: res.updated.length,
      tagId: tag?.id ?? null,
      jobChanges,
    };
  } catch (err) {
    if (err instanceof m.InputError) return { ok: false, error: err.message };
    throw err;
  }
}

// ─── Duplicates ───────────────────────────────────────────────────────────────

export async function mergeAction(form: FormData): Promise<void> {
  await requireUser();
  const keep = String(form.get('keep') ?? '');
  const drop = String(form.get('drop') ?? '');
  const take: Partial<Record<m.MergeField, 'keep' | 'drop'>> = {};
  for (const f of m.MERGE_FIELDS) {
    const v = form.get(`take.${f}`);
    if (v === 'keep' || v === 'drop') take[f] = v;
  }
  m.mergePeople(db(), keep, drop, take);
  revalidatePath('/people', 'layout');
  redirect(`/people/${keep}?merged=1`);
}

export async function dismissDuplicateAction(form: FormData): Promise<void> {
  await requireUser();
  m.dismissDuplicate(db(), String(form.get('a') ?? ''), String(form.get('b') ?? ''));
  revalidatePath('/people/duplicates');
}

// ─── Bulk edit ────────────────────────────────────────────────────────────────

export async function bulkEditAction(
  ids: string[],
  edit: m.BulkEdit,
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  await requireUser();
  try {
    const count = m.bulkEditPeople(db(), ids, edit);
    revalidatePath('/people', 'layout');
    return { ok: true, count };
  } catch (err) {
    if (err instanceof m.InputError) return { ok: false, error: err.message };
    throw err;
  }
}

// ─── Capture ──────────────────────────────────────────────────────────────────

/** Make a new key for the iOS Shortcut; the old one stops working. Shown once. */
export async function newCaptureKeyAction(): Promise<string> {
  await requireUser();
  const key = createCaptureKey();
  await noteSecurity({ kind: 'key_made', detail: 'Capture key', keyId: 'capture' });
  return key;
}
