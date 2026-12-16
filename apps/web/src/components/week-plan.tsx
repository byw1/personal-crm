'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { shortDay } from '@crm/core/shared';
import {
  aiPlanAction,
  approvePlanAction,
  rebuildPlanAction,
  savePlanDraftAction,
} from '@/server/send-actions';
import type { WeekPlan } from '@/server/model/plan';
import { Spinner, accentButtonClass, inputClass, quietButtonClass } from './ui';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayName = (day: string) => DAY_NAMES[new Date(`${day}T12:00:00Z`).getUTCDay()]!;

/**
 * The week on one screen: each day with who to reach and the text drafted
 * for them, plus a dinner. Untick, move to another day or edit anything;
 * Approve saves the texts as drafts for their days. Nothing is sent from
 * here: each text still waits for your Send on its day.
 */
export function WeekPlanView({ initial, ai }: { initial: WeekPlan; ai: boolean }) {
  const [plan, setPlan] = useState(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [writing, setWriting] = useState(false);
  const [approved, setApproved] = useState<{ drafts: number; dinner: boolean } | null>(
    initial.approvedAt ? { drafts: -1, dinner: false } : null,
  );
  const dirty = useRef(false);

  // Keep edits (debounced) so leaving the page loses nothing.
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => void savePlanDraftAction(plan), 1200);
    return () => clearTimeout(t);
  }, [plan]);

  const edit = (fn: (p: WeekPlan) => WeekPlan) => {
    dirty.current = true;
    setApproved(null);
    setPlan((p) => fn(p));
  };
  const editItem = (personId: string, patch: Partial<WeekPlan['items'][number]>) =>
    edit((p) => ({
      ...p,
      items: p.items.map((it) => (it.personId === personId ? { ...it, ...patch } : it)),
    }));

  const included = plan.items.filter((i) => i.include);
  const sendable = included.filter((i) => i.to && i.body.trim()).length;

  const approve = () =>
    start(async () => {
      const res = await approvePlanAction(plan);
      if (!res.ok) return setError(res.error);
      setError(null);
      setApproved(res.value);
    });

  const writeWithClaude = () => {
    setWriting(true);
    setError(null);
    void aiPlanAction(plan).then((res) => {
      setWriting(false);
      if (!res.ok) return setError(res.error);
      dirty.current = false;
      setPlan(res.value);
    });
  };

  const startOver = () =>
    start(async () => {
      const res = await rebuildPlanAction();
      if (!res.ok) return setError(res.error);
      dirty.current = false;
      setApproved(null);
      setPlan(res.value);
    });

  return (
    <div className="space-y-5 pb-24">
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-card dark:border-neutral-800 dark:bg-neutral-950">
        <p className="text-[15px]">{plan.focus}</p>
        {plan.overflow > 0 ? (
          <p className="mt-1 text-xs text-neutral-500">
            {plan.overflow} more {plan.overflow === 1 ? 'person is' : 'people are'} due; they’ll be
            in next week’s plan.
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {ai ? (
            <button
              type="button"
              className={quietButtonClass}
              onClick={writeWithClaude}
              disabled={writing || pending || !plan.items.length}
            >
              {writing ? <Spinner /> : '✦'}{' '}
              {plan.ai ? 'Rewrite with Claude' : 'Write the texts with Claude'}
            </button>
          ) : (
            <Link href="/settings/ai" className="text-xs text-neutral-500 underline">
              Turn on AI to have Claude write each text from your notes
            </Link>
          )}
          <button type="button" className={quietButtonClass} onClick={startOver} disabled={pending}>
            Start over
          </button>
        </div>
      </div>

      {plan.days.map((day) => {
        const items = plan.items.filter((i) => i.day === day);
        const dinnerToday = plan.dinner?.day === day ? plan.dinner : null;
        return (
          <section
            key={day}
            aria-label={`${dayName(day)} ${shortDay(day).replace(/^\w+,\s*/, '')}`}
          >
            <h2 className="mb-1.5 px-1 text-[13px] font-medium">
              {dayName(day)}{' '}
              <span className="text-neutral-500">{shortDay(day).replace(/^\w+,\s*/, '')}</span>
            </h2>
            <div className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-950">
              {items.length === 0 && !dinnerToday ? (
                <p className="px-3 py-2.5 text-sm text-neutral-500">Nothing planned. A free day.</p>
              ) : null}
              {items.map((it) => (
                <div key={it.personId} className={`px-3 py-2.5 ${it.include ? '' : 'opacity-50'}`}>
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-accent-600"
                      checked={it.include}
                      onChange={(e) => editItem(it.personId, { include: e.target.checked })}
                      aria-label={`Include ${it.name}`}
                    />
                    <div className="min-w-0 flex-1">
                      <Link href={`/people/${it.personId}`} className="font-medium hover:underline">
                        {it.name}
                      </Link>
                      <span className="ml-2 text-xs text-neutral-500">{it.reason}</span>
                      <button
                        type="button"
                        className="block w-full truncate text-left text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                        onClick={() => setOpen(open === it.personId ? null : it.personId)}
                        aria-expanded={open === it.personId}
                      >
                        {it.body || 'No text'}
                      </button>
                    </div>
                    <select
                      className="rounded-md border border-neutral-200 bg-white px-1.5 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                      value={it.day}
                      onChange={(e) => editItem(it.personId, { day: e.target.value })}
                      aria-label={`Day for ${it.name}`}
                    >
                      {plan.days.map((d) => (
                        <option key={d} value={d}>
                          {shortDay(d)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {open === it.personId ? (
                    <div className="mt-2 pl-7">
                      <textarea
                        className={`${inputClass} min-h-20`}
                        value={it.body}
                        maxLength={2000}
                        aria-label={`Text to ${it.name}`}
                        onChange={(e) => editItem(it.personId, { body: e.target.value })}
                      />
                      {!it.to ? (
                        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                          No phone number on file, so this one can only be called or copied.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))}
              {dinnerToday ? (
                <div className={`px-3 py-3 ${dinnerToday.include ? '' : 'opacity-50'}`}>
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-accent-600"
                      checked={dinnerToday.include}
                      onChange={(e) =>
                        edit((p) => ({
                          ...p,
                          dinner: p.dinner ? { ...p.dinner, include: e.target.checked } : null,
                        }))
                      }
                      aria-label="Include the dinner"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        🍽 Dinner with {dinnerToday.people.map((p) => p.firstName).join(', ')}
                      </p>
                      <p className="text-xs text-neutral-500">
                        All {dinnerToday.label}. You’ll get a reminder to send the invite two days
                        before.
                      </p>
                      <textarea
                        className={`${inputClass} mt-2 min-h-16`}
                        value={dinnerToday.invite}
                        aria-label="Dinner invite"
                        onChange={(e) =>
                          edit((p) => ({
                            ...p,
                            dinner: p.dinner ? { ...p.dinner, invite: e.target.value } : null,
                          }))
                        }
                      />
                    </div>
                    <select
                      className="rounded-md border border-neutral-200 bg-white px-1.5 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                      value={dinnerToday.day}
                      aria-label="Day for the dinner"
                      onChange={(e) =>
                        edit((p) => ({
                          ...p,
                          dinner: p.dinner ? { ...p.dinner, day: e.target.value } : null,
                        }))
                      }
                    >
                      {plan.days.map((d) => (
                        <option key={d} value={d}>
                          {shortDay(d)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        );
      })}

      <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-20 px-4 md:bottom-6">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/95">
          <p className="text-sm" role="status">
            {approved ? (
              <>
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  ✓ Approved.
                </span>{' '}
                Each text waits on{' '}
                <Link href="/send" className="underline">
                  Send texts
                </Link>{' '}
                on its day.
              </>
            ) : (
              <>
                {included.length} {included.length === 1 ? 'person' : 'people'} · {sendable}{' '}
                {sendable === 1 ? 'text' : 'texts'}
                {plan.dinner?.include ? ' · 1 dinner' : ''}
              </>
            )}
          </p>
          <button
            type="button"
            className={accentButtonClass}
            onClick={approve}
            disabled={pending || (!included.length && !plan.dinner?.include)}
          >
            {pending ? <Spinner /> : null} {approved ? 'Approve again' : 'Approve week'}
          </button>
          {error ? (
            <p role="alert" className="w-full text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
