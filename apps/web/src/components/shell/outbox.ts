'use client';

import { useSyncExternalStore } from 'react';
import type { SnoozeKey } from '@crm/core/shared';
import { Outbox, type OutboxKind, type OutboxOp, type Performer } from '@/lib/outbox';
import {
  addReminderAction,
  completeReminderAction,
  deleteReminderAction,
  quickLogTouch,
  snoozePersonPreset,
  snoozeReminderPreset,
} from '@/server/checkin-actions';

/** The browser's one outbox, wired to the real server actions. */

type Args = unknown[];
const PERFORM: Record<
  OutboxKind,
  (args: Args, meta: { opId: string; at: string }) => Promise<unknown>
> = {
  logTouch: ([personId, kind], meta) =>
    quickLogTouch(personId as string, kind as 'call' | 'text' | 'meet', meta),
  snoozePerson: ([personId, key], meta) =>
    snoozePersonPreset(personId as string, key as SnoozeKey, meta),
  completeReminder: ([id, personId], meta) =>
    completeReminderAction(id as string, personId as string | null, meta),
  snoozeReminder: ([id, key, personId], meta) =>
    snoozeReminderPreset(id as string, key as SnoozeKey, personId as string | null, meta),
  deleteReminder: ([id, personId], meta) =>
    deleteReminderAction(id as string, personId as string | null, meta),
  addReminder: ([input], meta) =>
    addReminderAction(input as Parameters<typeof addReminderAction>[0], meta),
};

const perform: Performer = async (op: OutboxOp) => {
  const run = PERFORM[op.kind];
  if (!run) return { ok: false, error: 'This app version can’t send that change.' };
  return (await run(op.args, { opId: op.id, at: op.at })) as Awaited<ReturnType<Performer>>;
};

let box: Outbox | null = null;

export function outbox(): Outbox {
  if (!box) {
    const hasWindow = typeof window !== 'undefined';
    box = new Outbox(
      perform,
      hasWindow ? safeStorage() : null,
      () => !hasWindow || navigator.onLine !== false,
    );
    if (hasWindow) {
      window.addEventListener('storage', (e) => {
        if (e.key === null || e.key.startsWith('crm.outbox')) box?.reload();
      });
    }
  }
  return box;
}

function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const EMPTY: readonly OutboxOp[] = [];

/** Taps waiting to sync, re-rendering when that changes. */
export function usePendingOps(): readonly OutboxOp[] {
  return useSyncExternalStore(
    (fn) => outbox().subscribe(fn),
    () => outbox().pending(),
    () => EMPTY,
  );
}
