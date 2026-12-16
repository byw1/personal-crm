'use server';

import { revalidatePath } from 'next/cache';
import { randomBytes } from 'node:crypto';
import { parseAct, parseDay, shortDay, todayIn, type ActCommand } from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import { rememberUndo, type UndoResult } from './undo';
import {
  InputError,
  bulkEditPeople,
  completeReminder,
  mergePeople,
  reopenReminder,
} from './model/mutations';
import { defaultLoopDay, listOpenLoops, remindLoop, reopenLoop, resolveLoop } from './model/loops';
import { applyEvenOut, planEvenOut, restoreSnoozes } from './model/load';
import {
  applyCadences,
  cadenceSuggestions,
  dismissCadenceSuggestion,
  restoreCadences,
  undismissCadenceSuggestion,
} from './model/cadence-fit';
import { cleanupFindings, runCleanup, undoCleanup } from './model/cleanup';
import { loopSettings, saveLoopSettings } from './model/loop-settings';
import { claudeLoopPass, nightlyPass } from './model/nightly';
import { actVocabulary, describeAct, resolveTarget, runAct } from './model/act';
import { pagePeople } from './people';
import { parsePeopleQuery } from '@/lib/people-query';
import { aiFeatures, completerFor } from './ai/runtime';
import { AiError } from './ai/client';
import { aiAct } from './ai/smart';

/**
 * Actions for the smarter daily loop: open loops, evening out the load,
 * cadences that fit, the nightly clean-up and ⌘K commands. Each change
 * returns an UndoResult so the page can offer Undo.
 */

const refreshAll = () => revalidatePath('/', 'layout');

// ─── Open loops ───────────────────────────────────────────────────────────────

export async function remindLoopAction(id: string, day?: string): Promise<UndoResult> {
  await requireUser();
  const today = todayIn();
  const loop = listOpenLoops(db()).find((l) => l.id === id);
  if (!loop) return { message: 'That one is already handled.', undo: null };
  const dueOn = day && parseDay(day) ? day : defaultLoopDay(loop, today);
  remindLoop(db(), id, dueOn);
  refreshAll();
  return {
    message: `Reminder set for ${dueOn === today ? 'today' : shortDay(dueOn)}.`,
    undo: rememberUndo(() => reopenLoop(db(), id), ['/']),
  };
}

export async function resolveLoopAction(
  id: string,
  status: 'done' | 'dismissed',
): Promise<UndoResult> {
  await requireUser();
  resolveLoop(db(), id, status === 'done' ? 'done' : 'dismissed');
  refreshAll();
  return {
    message: status === 'done' ? 'Marked done.' : 'Dismissed. It won’t come back.',
    undo: rememberUndo(() => reopenLoop(db(), id), ['/']),
  };
}

/** Have Claude read the last two weeks of notes for promises the rules missed. */
export async function findLoopsWithClaudeAction(): Promise<{ added?: number; error?: string }> {
  await requireUser();
  try {
    const added = await claudeLoopPass(db(), completerFor('loops'), new Date(), todayIn());
    refreshAll();
    return { added };
  } catch (err) {
    if (err instanceof AiError) return { error: err.message };
    throw err;
  }
}

// ─── Even out the load ────────────────────────────────────────────────────────

export async function evenOutAction(perDay?: number): Promise<UndoResult> {
  await requireUser();
  const d = db();
  const s = loopSettings(d);
  const target = perDay && perDay >= 1 && perDay <= 50 ? Math.round(perDay) : s.perDay;
  if (target !== s.perDay) saveLoopSettings(d, { perDay: target });
  const plan = planEvenOut(d, new Date(), todayIn(), target);
  if (!plan.moves.length) return { message: 'Nothing to move. You’re already even.', undo: null };
  const before = applyEvenOut(d, plan);
  refreshAll();
  const n = plan.moves.length;
  return {
    message: `Spread out ${n} check-in${n === 1 ? '' : 's'}, about ${target} a day through ${shortDay(plan.lastDay)}.`,
    undo: rememberUndo(() => restoreSnoozes(db(), before), ['/']),
  };
}

// ─── Cadences that fit ────────────────────────────────────────────────────────

export async function applyCadenceAction(personId: string, days: number): Promise<UndoResult> {
  await requireUser();
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new InputError('Pick a cadence.');
  const before = applyCadences(db(), [{ personId, days }]);
  refreshAll();
  return {
    message: 'Cadence updated.',
    undo: rememberUndo(() => restoreCadences(db(), before), ['/', `/people/${personId}`]),
  };
}

export async function applyAllCadencesAction(): Promise<UndoResult> {
  await requireUser();
  const list = cadenceSuggestions(db(), new Date());
  if (!list.length) return { message: 'Nothing to change.', undo: null };
  const before = applyCadences(
    db(),
    list.map((s) => ({ personId: s.personId, days: s.days })),
  );
  refreshAll();
  return {
    message: `Updated ${list.length} cadence${list.length === 1 ? '' : 's'}.`,
    undo: rememberUndo(() => restoreCadences(db(), before), ['/', '/circles']),
  };
}

export async function dismissCadenceAction(personId: string, days: number): Promise<UndoResult> {
  await requireUser();
  dismissCadenceSuggestion(db(), personId, days);
  refreshAll();
  return {
    message: 'Hidden. It comes back only if your rhythm changes.',
    undo: rememberUndo(() => undismissCadenceSuggestion(db(), personId), ['/circles']),
  };
}

// ─── Settings, clean-up and the nightly pass ─────────────────────────────────

export async function saveLoopSettingsAction(form: FormData): Promise<void> {
  await requireUser();
  const perDay = Number(form.get('perDay'));
  saveLoopSettings(db(), {
    perDay: Number.isFinite(perDay) ? perDay : undefined,
    autoEvenOut: form.get('autoEvenOut') === 'on',
    nightlyCleanup: form.get('nightlyCleanup') === 'on',
    findLoops: form.get('findLoops') === 'on',
  });
  revalidatePath('/settings/loop');
  revalidatePath('/');
}

export async function runCleanupNowAction(): Promise<UndoResult> {
  await requireUser();
  const r = runCleanup(db());
  refreshAll();
  const n = r.changes.length;
  return {
    message: n ? `Tidied ${n} thing${n === 1 ? '' : 's'}.` : 'Everything was already tidy.',
    undo: n ? rememberUndo(() => void undoCleanup(db()), ['/settings/loop']) : null,
  };
}

export async function undoCleanupAction(): Promise<UndoResult> {
  await requireUser();
  const n = undoCleanup(db());
  refreshAll();
  return {
    message: n ? `Put back ${n} change${n === 1 ? '' : 's'}.` : 'Nothing to put back.',
    undo: null,
  };
}

export async function runNightlyNowAction(): Promise<UndoResult> {
  await requireUser();
  const d = db();
  const complete = aiFeatures().loops ? completerFor('loops') : null;
  const s = await nightlyPass(d, new Date(), todayIn(), complete);
  refreshAll();
  const bits = [
    s.cleaned !== null ? `${s.cleaned} tidied` : null,
    `${s.loops + (s.aiLoops ?? 0)} open loop${s.loops + (s.aiLoops ?? 0) === 1 ? '' : 's'} found`,
    s.evenedOut !== null ? `${s.evenedOut} moved` : null,
  ].filter(Boolean);
  return {
    message: `Done: ${bits.join(', ')}.${s.aiError ? ` Claude: ${s.aiError}` : ''}`,
    undo: null,
  };
}

/** Merge one pair the clean-up is sure about. Merging can't be undone, so it's a button you press. */
export async function mergeCertainAction(keepId: string, dropId: string): Promise<UndoResult> {
  await requireUser();
  const d = db();
  const sure = cleanupFindings(d, new Date(), todayIn()).duplicates.find(
    (x) => x.keepId === keepId && x.dropId === dropId,
  );
  if (!sure) return { message: 'Those two aren’t a sure match any more.', undo: null };
  mergePeople(d, keepId, dropId, {});
  refreshAll();
  return { message: `Merged the two ${sure.name} records.`, undo: null };
}

export async function archiveStaleAction(ids: string[]): Promise<UndoResult> {
  await requireUser();
  const sure = new Set(cleanupFindings(db(), new Date(), todayIn()).stalePeople.map((p) => p.id));
  const list = ids.filter((id) => sure.has(id));
  if (!list.length) return { message: 'Nothing to archive.', undo: null };
  bulkEditPeople(db(), list, { kind: 'archive', value: true });
  refreshAll();
  return {
    message: `Archived ${list.length}. They’re under People → Archived.`,
    undo: rememberUndo(
      () => void bulkEditPeople(db(), list, { kind: 'archive', value: false }),
      ['/settings/loop'],
    ),
  };
}

export async function clearStaleRemindersAction(ids: string[]): Promise<UndoResult> {
  await requireUser();
  const today = todayIn();
  const sure = new Set(cleanupFindings(db(), new Date(), today).staleReminders.map((r) => r.id));
  const list = ids.filter((id) => sure.has(id));
  for (const id of list) completeReminder(db(), id, today);
  refreshAll();
  return {
    message: `Cleared ${list.length} old reminder${list.length === 1 ? '' : 's'}.`,
    undo: rememberUndo(() => {
      for (const id of list) reopenReminder(db(), id);
    }, ['/settings/loop']),
  };
}

// ─── ⌘K commands ──────────────────────────────────────────────────────────────

/** Smart lists resolve through the People screen's own filter. */
const listIds = (query: string) => {
  const q = parsePeopleQuery(query);
  return pagePeople(
    {
      q: q.q,
      circleId: q.circle,
      tagId: q.tag,
      city: q.city,
      companyId: q.company,
      archived: q.archived === '1',
      starred: q.starred === '1',
      health: q.health === 'due' || q.health === 'soon' ? q.health : undefined,
      touched: q.touched === 'never' ? 'never' : undefined,
      addedWithinDays: q.added ? Number.parseInt(q.added, 10) || undefined : undefined,
    },
    { offset: 0, limit: 5000 },
  ).people.map((p) => p.id);
};

export type ActPreview =
  { kind: 'command'; title: string; count: number; token: string } | { kind: 'none'; ai: boolean };

// Commands Claude read, kept server-side until you press Enter (ten minutes).
const g = globalThis as unknown as { __crmActs?: Map<string, { cmd: ActCommand; at: number }> };
const pending = (g.__crmActs ??= new Map());

function stash(cmd: ActCommand): string {
  const now = Date.now();
  for (const [k, v] of pending) if (now - v.at > 10 * 60_000) pending.delete(k);
  const token = randomBytes(12).toString('base64url');
  pending.set(token, { cmd, at: now });
  return token;
}

function preview(cmd: ActCommand): ActPreview {
  const ids = resolveTarget(db(), cmd.target, new Date(), {
    archived: cmd.verb === 'unarchive',
    listIds,
  });
  return {
    kind: 'command',
    title: describeAct(cmd, ids.length),
    count: ids.length,
    token: stash(cmd),
  };
}

/** What a typed command would do, with a count. Changes nothing. */
export async function previewActAction(text: string): Promise<ActPreview> {
  await requireUser();
  const cmd = parseAct(text, todayIn(), actVocabulary(db()));
  if (!cmd) return { kind: 'none', ai: aiFeatures().act };
  return preview(cmd);
}

/** Ask Claude to read a command the rules couldn't. Changes nothing. */
export async function aiPreviewActAction(
  text: string,
): Promise<ActPreview | { kind: 'error'; error: string }> {
  await requireUser();
  try {
    const cmd = await aiAct(completerFor('act'), text, todayIn(), actVocabulary(db()));
    if (!cmd)
      return { kind: 'error', error: 'Claude couldn’t read that as a change to people here.' };
    return preview(cmd);
  } catch (err) {
    if (err instanceof AiError) return { kind: 'error', error: err.message };
    throw err;
  }
}

/** Run a previewed command. Who it applies to is worked out again now. */
export async function runActAction(token: string): Promise<UndoResult & { error?: string }> {
  await requireUser();
  const entry = pending.get(token);
  if (!entry) return { message: 'That expired. Type it again.', undo: null, error: 'expired' };
  pending.delete(token);
  const d = db();
  const ids = resolveTarget(d, entry.cmd.target, new Date(), {
    archived: entry.cmd.verb === 'unarchive',
    listIds,
  });
  try {
    const res = runAct(d, entry.cmd, ids);
    refreshAll();
    return { message: res.message, undo: rememberUndo(res.undo, ['/', '/people']) };
  } catch (err) {
    if (err instanceof InputError) return { message: err.message, undo: null, error: err.message };
    throw err;
  }
}
