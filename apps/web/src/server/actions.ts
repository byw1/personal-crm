'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  companies,
  eq,
  notes,
  positions,
  searchIndex,
  talkingPoints,
  type Database,
} from '@crm/db';
import {
  parsePartialDate,
  RELATIONSHIP_KINDS,
  type ContactKind,
  type RelationshipKind,
  todayIn,
} from '@crm/core';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import { setPersonPrivate } from './platform/private';
import { setFieldValue } from './model/fields';
import { moveToTrash, restoreFromTrash } from './model/trash';
import { startFollowUps } from './model/intake';
import { removeDetail, restoreDetail, type DetailKind } from './model/detail-rows';
import { rememberUndo, type UndoResult } from './undo';

/**
 * Server actions for the people and company screens. Each checks the session,
 * calls a mutation in model/mutations.ts and refreshes the pages that show it.
 * Form actions return `{ error }` for the form to show, and keep what was typed.
 */
export type ActionState =
  { error?: string; ok?: boolean; id?: string; values?: Record<string, string> } | undefined;

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const opt = (form: FormData, key: string) => str(form, key) || null;
const int = (form: FormData, key: string) => {
  const v = str(form, key);
  if (!v) return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};
const values = (form: FormData) =>
  Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string')) as Record<
    string,
    string
  >;

/** Run a mutation; turn InputErrors into a message for the form. */
async function attempt(
  form: FormData | null,
  fn: () => void | Promise<void>,
): Promise<ActionState> {
  await requireUser();
  try {
    await fn();
    return { ok: true };
  } catch (err) {
    if (err instanceof m.InputError)
      return { error: err.message, values: form ? values(form) : undefined };
    throw err;
  }
}

const refreshPerson = (id: string) => {
  revalidatePath(`/people/${id}`);
  revalidatePath('/people');
};

/** Delete a small row on a person page, keeping a copy for Undo. */
async function removeDetailAction(
  personId: string,
  kind: DetailKind,
  id: string,
  message: string,
): Promise<UndoResult> {
  await requireUser();
  const snap = removeDetail(db(), kind, id);
  refreshPerson(personId);
  // A relationship shows on the other person's page too.
  const other = snap?.row.relatedPersonId;
  if (typeof other === 'string') refreshPerson(other);
  return {
    message,
    undo: snap
      ? rememberUndo(
          () => restoreDetail(db(), snap),
          [`/people/${personId}`, ...(typeof other === 'string' ? [`/people/${other}`] : [])],
        )
      : null,
  };
}

// ─── People ───────────────────────────────────────────────────────────────────

export async function createPersonAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  let id = '';
  const res = await attempt(form, () => {
    // One transaction, so a failed follow-up plan never leaves a half-added person.
    id = db().transaction((tx) => {
      const t = tx as unknown as Database;
      const newId = m.createPerson(t, {
        firstName: str(form, 'firstName'),
        lastName: opt(form, 'lastName'),
        company: opt(form, 'company'),
        title: opt(form, 'title'),
        email: opt(form, 'email'),
        phone: opt(form, 'phone'),
        city: opt(form, 'city'),
        circleId: opt(form, 'circleId'),
        howWeMet: opt(form, 'howWeMet'),
        introducedById: opt(form, 'introducedById'),
        link: opt(form, 'link'),
        note: opt(form, 'note'),
        source: (['capture', 'scan'] as const).find((s) => s === str(form, 'source')) ?? 'manual',
      });
      if (str(form, 'followUps') === 'on') startFollowUps(t, newId, todayIn());
      return newId;
    });
    revalidatePath('/follow-ups');
  });
  if (res?.error) return res;
  revalidatePath('/people');
  redirect(`/people/${id}`);
}

export async function updatePersonAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = str(form, 'id');
  const metOnRaw = str(form, 'metOn');
  const metOn = parsePartialDate(metOnRaw);
  if (metOnRaw && !metOn) {
    return { error: 'Write “when you met” as 2019, 2019-06 or 2019-06-14.', values: values(form) };
  }
  const cadenceRaw = str(form, 'cadence');
  const res = await attempt(form, () => {
    db().transaction((tx) => {
      const t = tx as unknown as Database;
      m.updatePerson(t, id, {
        firstName: str(form, 'firstName'),
        lastName: opt(form, 'lastName'),
        nickname: opt(form, 'nickname'),
        summary: opt(form, 'summary'),
        howWeMet: opt(form, 'howWeMet'),
        metOn,
        introducedById: opt(form, 'introducedById'),
        city: opt(form, 'city'),
        region: opt(form, 'region'),
        country: opt(form, 'country'),
        timeZone: opt(form, 'timeZone'),
        circleId: opt(form, 'circleId'),
        // "" = use the circle's; "0" = never; a number = every N days.
        cadenceDays: cadenceRaw === '' ? null : Number.parseInt(cadenceRaw, 10) || 0,
      });
      m.setPersonTags(t, id, str(form, 'tags').split(','));
      for (const [key, value] of form) {
        if (key.startsWith('field:')) setFieldValue(t, id, key.slice(6), String(value));
      }
    });
  });
  if (res?.error) return res;
  refreshPerson(id);
  redirect(`/people/${id}`);
}

export async function setStarred(id: string, starred: boolean) {
  await requireUser();
  m.updatePerson(db(), id, { starred });
  refreshPerson(id);
}

/** Hide someone from API keys, Claude over MCP, webhooks and Comms, or stop hiding them. */
export async function setPrivate(id: string, isPrivate: boolean) {
  await requireUser();
  setPersonPrivate(db(), id, isPrivate);
  refreshPerson(id);
}

export async function archivePerson(id: string, archived: boolean) {
  await requireUser();
  m.updatePerson(db(), id, { archivedAt: archived ? new Date() : null });
  refreshPerson(id);
}

/** Moves to the trash; restorable until the trash is emptied. The page offers Undo. */
export async function trashPerson(id: string): Promise<UndoResult> {
  await requireUser();
  moveToTrash(db(), 'person', id);
  refreshPerson(id);
  revalidatePath('/trash');
  return {
    message: 'Moved to the trash.',
    undo: rememberUndo(
      () => restoreFromTrash(db(), 'person', id),
      [`/people/${id}`, '/people', '/trash'],
    ),
  };
}

export async function restorePerson(id: string) {
  await requireUser();
  restoreFromTrash(db(), 'person', id);
  refreshPerson(id);
  revalidatePath('/trash');
}

// ─── Details on the person page ───────────────────────────────────────────────

export async function addContactAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const personId = str(form, 'personId');
  const kind = (str(form, 'kind') || 'other') as ContactKind;
  const res = await attempt(form, () => {
    m.addContact(db(), personId, { kind, value: str(form, 'value'), label: opt(form, 'label') });
  });
  refreshPerson(personId);
  return res;
}

export async function removeContact(personId: string, id: string): Promise<UndoResult> {
  return removeDetailAction(personId, 'contact', id, 'Removed.');
}

export async function addPositionAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const personId = str(form, 'personId');
  const res = await attempt(form, () => {
    m.addPosition(db(), personId, {
      company: str(form, 'company'),
      title: opt(form, 'title'),
      startedOn: parsePartialDate(str(form, 'startedOn')),
      endedOn: parsePartialDate(str(form, 'endedOn')),
    });
  });
  refreshPerson(personId);
  revalidatePath('/companies');
  return res;
}

export async function endPosition(personId: string, id: string, ended: boolean) {
  await requireUser();
  const today = new Date().toISOString().slice(0, 7);
  db()
    .update(positions)
    .set({ endedOn: ended ? today : null })
    .where(eq(positions.id, id))
    .run();
  refreshPerson(personId);
}

export async function removePosition(personId: string, id: string): Promise<UndoResult> {
  return removeDetailAction(personId, 'position', id, 'Job removed.');
}

export async function addDateAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const personId = str(form, 'personId');
  const remind = str(form, 'remind');
  const res = await attempt(form, () => {
    m.addImportantDate(db(), personId, {
      kind: (str(form, 'kind') || 'birthday') as 'birthday' | 'anniversary' | 'other',
      label: opt(form, 'label'),
      month: int(form, 'month') ?? 0,
      day: int(form, 'day') ?? 0,
      year: int(form, 'year'),
      remindDaysBefore: remind === 'none' ? null : Number.parseInt(remind || '0', 10),
    });
  });
  refreshPerson(personId);
  return res;
}

export async function removeDate(personId: string, id: string): Promise<UndoResult> {
  return removeDetailAction(personId, 'date', id, 'Date removed.');
}

export async function addRelationshipAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const personId = str(form, 'personId');
  const kind = str(form, 'kind') as RelationshipKind;
  if (!RELATIONSHIP_KINDS.includes(kind)) return { error: 'Pick how they’re related.' };
  const relatedPersonId = opt(form, 'relatedPersonId');
  const res = await attempt(form, () => {
    m.addRelationship(db(), personId, {
      kind,
      relatedPersonId,
      relatedName: opt(form, 'relatedName'),
      label: opt(form, 'label'),
    });
  });
  refreshPerson(personId);
  if (relatedPersonId) refreshPerson(relatedPersonId);
  return res;
}

export async function removeRelationship(personId: string, id: string): Promise<UndoResult> {
  return removeDetailAction(personId, 'relationship', id, 'Relationship removed.');
}

// ─── Talk about next time ─────────────────────────────────────────────────────

export async function addTalkingPointAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const personId = str(form, 'personId');
  const res = await attempt(form, () => {
    m.addTalkingPoint(db(), personId, str(form, 'body'));
  });
  refreshPerson(personId);
  return res;
}

export async function completeTalkingPoint(personId: string, id: string, done: boolean) {
  await requireUser();
  db()
    .update(talkingPoints)
    .set({ doneAt: done ? new Date() : null })
    .where(eq(talkingPoints.id, id))
    .run();
  refreshPerson(personId);
}

export async function removeTalkingPoint(personId: string, id: string): Promise<UndoResult> {
  return removeDetailAction(personId, 'talkingPoint', id, 'Removed.');
}

// ─── Notes ────────────────────────────────────────────────────────────────────

const refreshSubject = (personId: string | null, companyId: string | null) => {
  if (personId) refreshPerson(personId);
  if (companyId) revalidatePath(`/companies/${companyId}`);
  // Mentioned people's timelines change too.
  revalidatePath('/people/[id]', 'page');
  revalidatePath('/companies/[id]', 'page');
};

export async function createNoteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const personId = opt(form, 'personId');
  const companyId = opt(form, 'companyId');
  let id = '';
  const res = await attempt(form, () => {
    id = m.createNote(db(), {
      body: String(form.get('body') ?? ''),
      personId,
      companyId,
      pinned: form.get('pinned') === 'on',
    });
  });
  refreshSubject(personId, companyId);
  // The form attaches files to it next.
  return res?.ok ? { ...res, id } : res;
}

export async function updateNoteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = str(form, 'id');
  const res = await attempt(form, () => m.updateNote(db(), id, String(form.get('body') ?? '')));
  const note = db().select().from(notes).where(eq(notes.id, id)).get();
  refreshSubject(note?.personId ?? null, note?.companyId ?? null);
  return res;
}

export async function pinNote(id: string, pinned: boolean) {
  await requireUser();
  m.setNotePinned(db(), id, pinned);
  const note = db().select().from(notes).where(eq(notes.id, id)).get();
  refreshSubject(note?.personId ?? null, note?.companyId ?? null);
}

export async function deleteNote(id: string): Promise<UndoResult> {
  await requireUser();
  moveToTrash(db(), 'note', id);
  const note = db().select().from(notes).where(eq(notes.id, id)).get();
  refreshSubject(note?.personId ?? null, note?.companyId ?? null);
  revalidatePath('/trash');
  return {
    message: 'Note deleted.',
    undo: rememberUndo(
      () => restoreFromTrash(db(), 'note', id),
      [
        note?.personId ? `/people/${note.personId}` : '/people',
        note?.companyId ? `/companies/${note.companyId}` : '/companies',
        '/trash',
      ],
    ),
  };
}

// ─── Touches ──────────────────────────────────────────────────────────────────

export async function logTouchAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const personId = str(form, 'personId');
  const others = form.getAll('with').map(String);
  const day = str(form, 'on');
  const occurredAt =
    day && day !== new Date().toISOString().slice(0, 10) ? new Date(`${day}T12:00:00`) : new Date();
  const res = await attempt(form, () => {
    m.logTouch(db(), {
      personIds: [personId, ...others],
      kind: (str(form, 'kind') || 'other') as m.TouchKind,
      occurredAt,
      body: opt(form, 'body'),
      talkingPointIds: form.getAll('done').map(String),
    });
  });
  for (const id of [personId, ...others]) refreshPerson(id);
  return res;
}

export async function deleteTouch(personId: string, id: string): Promise<UndoResult> {
  await requireUser();
  m.deleteTouch(db(), id);
  refreshPerson(personId);
  revalidatePath('/trash');
  return {
    message: 'Touch deleted.',
    undo: rememberUndo(
      () => restoreFromTrash(db(), 'touch', id),
      [`/people/${personId}`, '/people', '/trash'],
    ),
  };
}

// ─── Companies ────────────────────────────────────────────────────────────────

const companyInput = (form: FormData): m.CompanyInput => ({
  name: str(form, 'name'),
  website: opt(form, 'website'),
  summary: opt(form, 'summary'),
  city: opt(form, 'city'),
  region: opt(form, 'region'),
  country: opt(form, 'country'),
});

export async function createCompanyAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  let id = '';
  const res = await attempt(form, () => {
    id = m.createCompany(db(), companyInput(form));
  });
  if (res?.error) return res;
  revalidatePath('/companies');
  redirect(`/companies/${id}`);
}

export async function updateCompanyAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const id = str(form, 'id');
  const res = await attempt(form, () => m.updateCompany(db(), id, companyInput(form)));
  if (res?.error) return res;
  revalidatePath(`/companies/${id}`);
  revalidatePath('/companies');
  revalidatePath('/people/[id]', 'page');
  redirect(`/companies/${id}`);
}

export async function archiveCompany(id: string, archived: boolean) {
  await requireUser();
  db()
    .update(companies)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(companies.id, id))
    .run();
  revalidatePath(`/companies/${id}`);
  revalidatePath('/companies');
}

export async function trashCompany(id: string): Promise<UndoResult> {
  await requireUser();
  moveToTrash(db(), 'company', id);
  revalidatePath(`/companies/${id}`);
  revalidatePath('/companies');
  revalidatePath('/trash');
  return {
    message: 'Company moved to the trash.',
    undo: rememberUndo(
      () => restoreFromTrash(db(), 'company', id),
      [`/companies/${id}`, '/companies', '/trash'],
    ),
  };
}

/** For the search box and @mention picker. */
/** People whose name matches what was typed, for the person picker. */
export async function findPeople(q: string, excludeId?: string) {
  await requireUser();
  return searchIndex(db(), q, { kinds: ['person'], limit: 11 })
    .filter((h) => h.id !== excludeId)
    .slice(0, 10)
    .map((h) => ({ id: h.id, name: h.title }));
}

export async function searchPeopleAndCompanies(q: string) {
  await requireUser();
  return searchIndex(db(), q, { kinds: ['person', 'company'], limit: 8 }).map((h) => ({
    kind: h.kind as 'person' | 'company',
    id: h.id,
    name: h.title,
  }));
}
