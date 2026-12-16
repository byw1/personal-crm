'use server';

import { revalidatePath } from 'next/cache';
import { todayIn } from '@crm/core/shared';
import { db } from './db';
import { requireUser } from './session';
import * as m from './model/mutations';
import {
  retrySend,
  saveTextSettings,
  sendMode,
  sendText,
  undoSend,
  type SendResult,
  type TextSettings,
} from './model/outbox';
import {
  approvePlan,
  buildPlan,
  checkedPlan,
  savePlan,
  savePlanSettings,
  type PlanSettings,
  type WeekPlan,
} from './model/plan';
import { AiError } from './ai/client';
import { completerFor } from './ai/runtime';
import { aiWritePlan } from './ai/plan';
import { loadNotifySettings, openSecret } from './notify/settings';
import { sendEmail } from './notify/email';
import { imapReader } from './notify/imap';
import {
  applyReply,
  checkReplies,
  replySettings,
  saveReplySettings,
  type ReplyOutcome,
  type ReplySettings,
} from './notify/reply';

/**
 * Server actions for sending texts, the Sunday plan and digest replies.
 * Each returns `{ ok, value }` or `{ ok: false, error }`.
 */

export type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string };

async function run<T>(fn: () => T | Promise<T>): Promise<Result<T>> {
  await requireUser();
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof m.InputError || err instanceof AiError) {
      return { ok: false, error: err.message };
    }
    throw err;
  }
}

function refresh(personId?: string | null) {
  revalidatePath('/');
  revalidatePath('/send');
  revalidatePath('/people');
  if (personId) revalidatePath(`/people/${personId}`);
}

// ─── Texts ───────────────────────────────────────────────────────────────────

/**
 * Send one text you've read. Through the Mac when that's on and the Mac app
 * is running; otherwise logged here for the browser to open Messages.
 */
export async function sendTextAction(input: {
  personId: string;
  body: string;
  to?: string | null;
  draftId?: string | null;
}): Promise<Result<SendResult>> {
  const res = await run(() => {
    const d = db();
    return sendText(d, { ...input, via: sendMode(d), source: input.draftId ? 'plan' : 'send' });
  });
  refresh(input.personId);
  return res;
}

export async function undoSendAction(id: string, personId?: string): Promise<Result> {
  const res = await run(() => undoSend(db(), id));
  refresh(personId);
  return res as Result;
}

export async function retrySendAction(id: string): Promise<Result> {
  const res = await run(() => retrySend(db(), id));
  revalidatePath('/send');
  return res as Result;
}

export async function saveTextSettingsAction(
  s: Partial<TextSettings>,
): Promise<Result<TextSettings>> {
  const res = await run(() =>
    saveTextSettings(db(), {
      ...(typeof s.sendFromMac === 'boolean' ? { sendFromMac: s.sendFromMac } : {}),
      ...(Number.isInteger(s.undoSeconds) ? { undoSeconds: s.undoSeconds } : {}),
    }),
  );
  revalidatePath('/settings/texts');
  revalidatePath('/send');
  return res;
}

// ─── The week plan ───────────────────────────────────────────────────────────

/** A fresh plan from who's due now (replaces an unapproved one). */
export async function rebuildPlanAction(): Promise<Result<WeekPlan>> {
  return run(() => {
    const d = db();
    const plan = buildPlan(d, new Date(), todayIn());
    savePlan(d, plan);
    return plan;
  });
}

/** Let Claude write the texts and the week's focus line. */
export async function aiPlanAction(plan: WeekPlan): Promise<Result<WeekPlan>> {
  return run(async () => {
    const d = db();
    const today = todayIn();
    const checked = checkedPlan(d, plan, today);
    const better = await aiWritePlan(d, completerFor('plan'), checked, today);
    savePlan(d, better);
    return better;
  });
}

/** Keep edits without approving (so leaving the page loses nothing). */
export async function savePlanDraftAction(plan: WeekPlan): Promise<Result> {
  return (await run(() => {
    const d = db();
    savePlan(d, checkedPlan(d, plan, todayIn()));
  })) as Result;
}

export async function approvePlanAction(
  plan: WeekPlan,
): Promise<Result<{ drafts: number; dinner: boolean }>> {
  const res = await run(() => {
    const d = db();
    const today = todayIn();
    return approvePlan(d, checkedPlan(d, plan, today), today);
  });
  revalidatePath('/plan');
  refresh();
  return res;
}

export async function savePlanSettingsAction(
  s: Partial<PlanSettings>,
): Promise<Result<PlanSettings>> {
  const res = await run(() => savePlanSettings(db(), s));
  revalidatePath('/settings/texts');
  return res;
}

// ─── Digest replies ──────────────────────────────────────────────────────────

/** What a reply would do, without doing it (the "Try it" box). */
export async function previewReplyAction(text: string): Promise<Result<ReplyOutcome[]>> {
  return run(() =>
    applyReply(db(), String(text ?? '').slice(0, 5000), todayIn(), new Date(), { dryRun: true }),
  );
}

export async function saveReplySettingsAction(s: ReplySettings): Promise<Result<ReplySettings>> {
  const res = await run(() => {
    const d = db();
    const port = Number(s.imapPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new m.InputError('The IMAP port is a number, usually 993.');
    }
    const host = String(s.imapHost ?? '').trim();
    if (s.enabled && !host)
      throw new m.InputError('Add your IMAP server (where your mail arrives).');
    saveReplySettings(d, {
      enabled: !!s.enabled,
      imapHost: host,
      imapPort: port,
      imapSecure: s.imapSecure !== false,
    });
    return replySettings(d, loadNotifySettings(d).email);
  });
  revalidatePath('/settings/texts');
  return res;
}

/** Look for replies now, and say how it went (also tests the IMAP login). */
export async function checkRepliesNowAction(): Promise<Result<number>> {
  return run(async () => {
    const d = db();
    const s = loadNotifySettings(d);
    if (!s.email.host || !s.email.to) {
      throw new m.InputError('Set up the digest email first (Settings → Notifications).');
    }
    if (!replySettings(d, s.email).enabled) throw new m.InputError('Turn on replies first.');
    try {
      const { handled } = await checkReplies(
        d,
        s,
        { read: imapReader, send: sendEmail, pass: openSecret(s.email.passwordEnc) },
        new Date(),
        { force: true },
      );
      revalidatePath('/settings/texts');
      return handled;
    } catch (err) {
      throw new m.InputError(
        `Couldn't read your inbox: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });
}
