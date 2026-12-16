'use server';

import { revalidatePath } from 'next/cache';
import {
  parseCapture,
  snoozeUntil,
  todayIn,
  type ParsedCapture,
  type SnoozeKey,
} from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import {
  commitCapture,
  resolveCapture,
  type CapturePerson,
  type CapturePreview,
  type CaptureResult,
} from './model/capture';

/**
 * Server actions for the daily loop: one-tap touches, snoozes, reminders,
 * circles, quick capture and the weekly review. Plain async functions that
 * take ids (not forms), so buttons, the review screen, a command palette or
 * keyboard shortcuts can all call them. Errors come back as `{ error }`.
 */

export type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string };

async function run<T>(fn: () => T): Promise<Result<T>> {
  await requireUser();
  try {
    return { ok: true, value: fn() };
  } catch (err) {
    if (err instanceof m.InputError) return { ok: false, error: err.message };
    throw err;
  }
}

/** Every screen that shows who's due or what's on today. */
function refreshLoop(personIds: (string | null | undefined)[] = []) {
  revalidatePath('/');
  revalidatePath('/review');
  revalidatePath('/people');
  for (const id of personIds) if (id) revalidatePath(`/people/${id}`);
}

const today = () => todayIn();

/**
 * Offline replays. A tap made while the server couldn't be reached waits in
 * the browser's outbox and is sent again later, carrying the id it got when
 * tapped. If the first attempt did land (only its answer was lost), the
 * replay gets the remembered answer instead of logging a second touch.
 */
export interface OpMeta {
  /** Outbox id of this tap. */
  opId?: string;
  /** When it was tapped (ISO), for touches logged offline. */
  at?: string;
}
const OPS_KEPT = 500;
const g = globalThis as typeof globalThis & { __crmOps?: Map<string, Promise<unknown>> };
const ops = (g.__crmOps ??= new Map());

function once<T>(opId: string | undefined, fn: () => Promise<Result<T>>): Promise<Result<T>> {
  if (typeof opId !== 'string' || !/^op_[a-z0-9]{6,40}$/.test(opId)) return fn();
  const seen = ops.get(opId);
  if (seen) return seen as Promise<Result<T>>;
  // Kept as a promise, so a replay that arrives while the first try is still
  // running waits for it instead of doing the work twice.
  const res = fn();
  ops.set(opId, res);
  res.catch(() => ops.delete(opId));
  if (ops.size > OPS_KEPT) ops.delete(ops.keys().next().value!);
  return res;
}

/** A past moment sent by the browser, or undefined for "now". */
function pastMoment(at: string | undefined): Date | undefined {
  if (typeof at !== 'string') return undefined;
  const d = new Date(at);
  if (Number.isNaN(d.getTime()) || d.getTime() > Date.now()) return undefined;
  return d;
}

// ─── People ───────────────────────────────────────────────────────────────────

/** One tap: "Called", "Texted", "Met". Returns the touch id, for Undo. */
export async function quickLogTouch(personId: string, kind: m.TouchKind, meta: OpMeta = {}) {
  return once(meta.opId, async () => {
    const occurredAt = pastMoment(meta.at);
    const res = await run(() => m.logTouch(db(), { personIds: [personId], kind, occurredAt }));
    refreshLoop([personId]);
    return res;
  });
}

export async function undoTouch(personId: string, touchId: string) {
  const res = await run(() => m.deleteTouch(db(), touchId));
  refreshLoop([personId]);
  return res;
}

/** Snooze someone's check-in by preset; returns the day it ends, for the UI to say. */
export async function snoozePersonPreset(personId: string, key: SnoozeKey, meta: OpMeta = {}) {
  return once(meta.opId, async () => {
    const until = snoozeUntil(key, today());
    const res = await run(() => {
      m.snoozePerson(db(), personId, until);
      return until;
    });
    refreshLoop([personId]);
    return res;
  });
}

export async function unsnoozePerson(personId: string) {
  const res = await run(() => m.snoozePerson(db(), personId, null));
  refreshLoop([personId]);
  return res;
}

export async function setCircle(personId: string, circleId: string | null) {
  const res = await run(() => m.setPersonCircle(db(), personId, circleId || null));
  refreshLoop([personId]);
  return res;
}

// ─── Reminders ────────────────────────────────────────────────────────────────

export async function addReminderAction(
  input: {
    personId?: string | null;
    title: string;
    dueOn: string;
    repeat?: m.ReminderRepeat;
  },
  meta: OpMeta = {},
) {
  return once(meta.opId, async () => {
    const res = await run(() => m.addReminder(db(), input));
    refreshLoop([input.personId]);
    return res;
  });
}

/** Returns the id of the next copy of a repeating reminder, for Undo. */
export async function completeReminderAction(
  id: string,
  personId?: string | null,
  meta: OpMeta = {},
) {
  return once(meta.opId, async () => {
    const res = await run(() => m.completeReminder(db(), id, today()));
    refreshLoop([personId]);
    return res;
  });
}

export async function reopenReminderAction(
  id: string,
  spawnedId: string | null,
  personId?: string | null,
) {
  const res = await run(() => m.reopenReminder(db(), id, spawnedId));
  refreshLoop([personId]);
  return res;
}

export async function snoozeReminderPreset(
  id: string,
  key: SnoozeKey,
  personId?: string | null,
  meta: OpMeta = {},
) {
  return once(meta.opId, async () => {
    const until = snoozeUntil(key, today());
    const res = await run(() => {
      m.snoozeReminder(db(), id, until);
      return until;
    });
    refreshLoop([personId]);
    return res;
  });
}

export async function deleteReminderAction(
  id: string,
  personId?: string | null,
  meta: OpMeta = {},
) {
  return once(meta.opId, async () => {
    const res = await run(() => m.deleteReminder(db(), id));
    refreshLoop([personId]);
    return res;
  });
}

// ─── Circles ──────────────────────────────────────────────────────────────────

export async function updateCircleAction(
  id: string,
  patch: { name?: string; cadenceDays?: number | null },
) {
  const res = await run(() => m.updateCircle(db(), id, patch));
  refreshLoop();
  revalidatePath('/circles');
  revalidatePath('/people/[id]', 'page');
  return res;
}

// ─── Quick capture ────────────────────────────────────────────────────────────

/** Read a line and say what saving it would do. Changes nothing. */
export async function previewCapture(text: string): Promise<Result<CapturePreview>> {
  return run(() => resolveCapture(db(), parseCapture(text, today())));
}

/**
 * How the line was read, when Claude read it (AI quick capture) instead of
 * the rules. Checked here, since it comes from the browser.
 */
export type CaptureReading = Pick<ParsedCapture, 'kind' | 'company' | 'followUp'>;

const KINDS = ['call', 'text', 'meet', 'video', 'email'] as const;

function checkedReading(r: CaptureReading | undefined): Partial<CaptureReading> {
  if (!r || typeof r !== 'object') return {};
  const out: Partial<CaptureReading> = {};
  out.kind = KINDS.find((k) => k === r.kind) ?? null;
  out.company =
    typeof r.company === 'string' && r.company.trim() ? r.company.trim().slice(0, 120) : null;
  const fu = r.followUp;
  out.followUp =
    fu && typeof fu.dueOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fu.dueOn)
      ? {
          dueOn: fu.dueOn,
          title:
            typeof fu.title === 'string' && fu.title.trim() ? fu.title.trim().slice(0, 200) : null,
        }
      : null;
  return out;
}

/**
 * Save a line. `people` is what the preview settled on after any changes
 * (pick a different Sarah, or add a new one).
 */
export async function saveCapture(
  text: string,
  people: CapturePerson[],
  reading?: CaptureReading,
): Promise<Result<CaptureResult>> {
  const parsed = { ...parseCapture(text, today()), ...checkedReading(reading) };
  const res = await run(() => commitCapture(db(), { ...parsed, people }));
  if (res.ok) refreshLoop(res.value.personIds);
  return res;
}

// ─── Weekly review ────────────────────────────────────────────────────────────

export async function finishReview() {
  const res = await run(() => m.markReviewFinished(db()));
  revalidatePath('/');
  return res;
}
