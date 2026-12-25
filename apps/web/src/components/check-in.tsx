'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import {
  addDays,
  addMonths,
  shortDay,
  timeAgo,
  snoozePresets,
  todayIn,
  type SnoozeKey,
} from '@crm/core/shared';
import {
  reopenReminderAction,
  setCircle,
  undoTouch,
  unsnoozePerson,
} from '@/server/checkin-actions';
import type { SubmitResult } from '@/lib/outbox';
import { outbox } from './shell/outbox';
import type { DuePerson } from '@/server/model/today';
import { CircleBadge, Empty, HealthDot, buttonClass, inputClass } from './ui';

/**
 * The building blocks of the daily loop. Each is self-contained (calls its
 * own server action, shows its own Undo) so the Today screen, the person
 * page, the weekly review and any future palette or shortcut can reuse them.
 *
 * Taps are optimistic: the screen shows the result at once and the save
 * follows. Without a connection the tap waits in the outbox
 * (`shell/outbox.ts`) and syncs later; Undo still works, and a save the
 * server refuses puts things back and says why.
 */

const OFFLINE_UNDO = 'Can’t undo that while offline.';

/**
 * Undo something sent through the outbox: take it out of the queue if it's
 * still waiting, otherwise undo it on the server with what the server
 * answered (`undoWith`).
 */
async function undoSubmitted<T>(
  outcome: Promise<SubmitResult<T>>,
  undoWith: (value: T | undefined) => Promise<unknown>,
): Promise<string | null> {
  const res = await outcome;
  if (!res.ok) return null;
  if (res.queued && outbox().remove(res.opId)) return null;
  const value = res.queued ? outbox().resultOf<T>(res.opId) : res.value;
  try {
    await undoWith(value);
    return null;
  } catch {
    return OFFLINE_UNDO;
  }
}

const chip =
  'inline-flex items-center gap-1 rounded-full border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium transition-[background-color,border-color,color,transform] hover:border-accent-300 hover:bg-accent-50 hover:text-accent-800 active:scale-[0.97] disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-accent-800 dark:hover:bg-accent-950/50 dark:hover:text-accent-200';

/** Shows a message with an Undo button for a few seconds. */
function useUndo(ms = 8000) {
  const [msg, setMsg] = useState<{ text: string; undo?: () => void } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (text: string, undo?: () => void) => {
    clearTimeout(timer.current);
    setMsg({ text, undo });
    timer.current = setTimeout(() => setMsg(null), ms);
  };
  const node = msg ? (
    <span
      role="status"
      className="inline-flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400"
    >
      {msg.text}
      {msg.undo ? (
        <button
          type="button"
          className="font-medium underline"
          onClick={() => {
            msg.undo?.();
            setMsg(null);
          }}
        >
          Undo
        </button>
      ) : null}
    </span>
  ) : null;
  return { show, clear: () => setMsg(null), node };
}

export const QUICK_TOUCHES: { kind: 'call' | 'text' | 'meet'; label: string; done: string }[] = [
  { kind: 'call', label: 'Called', done: 'Logged a call' },
  { kind: 'text', label: 'Texted', done: 'Logged a text' },
  { kind: 'meet', label: 'Met', done: 'Logged a meetup' },
];

/**
 * One tap to say you were in touch. Updates last contacted and resets their
 * cadence; Undo deletes the touch again.
 */
export function LogTouchButtons({
  personId,
  onLogged,
  onOptimistic,
  className = '',
}: {
  personId: string;
  /** Called after a successful log (the review screen moves on). */
  onLogged?: (touchId: string) => void;
  /** Called at once on a tap (true), and with false if it's undone or fails. */
  onOptimistic?: (done: boolean) => void;
  className?: string;
}) {
  const [, start] = useTransition();
  const undo = useUndo();
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {QUICK_TOUCHES.map((t) => (
        <button
          key={t.kind}
          type="button"
          className={chip}
          title={`Log that you ${t.label.toLowerCase()} them today`}
          onClick={() => {
            if (busy.current) return;
            busy.current = true;
            setError(null);
            onOptimistic?.(true);
            const outcome = outbox().submit<string>('logTouch', [personId, t.kind], t.done);
            const takeBack = () =>
              start(async () => {
                onOptimistic?.(false);
                const err = await undoSubmitted(outcome, (touchId) =>
                  touchId ? undoTouch(personId, touchId) : Promise.resolve(),
                );
                if (err) {
                  setError(err);
                  onOptimistic?.(true);
                }
              });
            undo.show(t.done, takeBack);
            start(async () => {
              const res = await outcome;
              busy.current = false;
              if (!res.ok) {
                undo.clear();
                onOptimistic?.(false);
                setError(res.error);
                return;
              }
              if (res.queued) {
                undo.show(`${t.done} · will sync`, takeBack);
                return;
              }
              onLogged?.(res.value);
            });
          }}
        >
          {t.label}
        </button>
      ))}
      {undo.node}
      {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
    </div>
  );
}

/** A small popover of snooze presets, each with the day it lands on. */
export function SnoozeMenu({
  onPick,
  label = 'Snooze',
  disabled,
}: {
  onPick: (key: SnoozeKey, until: string) => void;
  label?: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayIn()), []);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  return (
    <details ref={ref} className="relative inline-block">
      <summary
        className={`${chip} cursor-pointer list-none [&::-webkit-details-marker]:hidden ${disabled ? 'pointer-events-none opacity-50' : ''}`}
      >
        {label} ▾
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-neutral-200 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
        {(today ? snoozePresets(today) : []).map((p) => (
          <button
            key={p.key}
            type="button"
            className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
            onClick={() => {
              if (ref.current) ref.current.open = false;
              onPick(p.key, p.until);
            }}
          >
            <span>{p.label}</span>
            <span className="text-xs text-neutral-500">{shortDay(p.until)}</span>
          </button>
        ))}
      </div>
    </details>
  );
}

/** Snooze someone's check-in nudge; shows when it's snoozed until, with a way to wake it. */
export function PersonSnooze({
  personId,
  snoozedUntil,
  onSnoozed,
  onOptimistic,
}: {
  personId: string;
  /** `YYYY-MM-DD` if currently snoozed. */
  snoozedUntil?: string | null;
  onSnoozed?: (until: string) => void;
  /** Called at once on a snooze (true), and with false if it's undone or fails. */
  onOptimistic?: (done: boolean) => void;
}) {
  const [pending, start] = useTransition();
  const undo = useUndo();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {snoozedUntil ? (
        <span className="text-xs text-neutral-500">
          Snoozed until {shortDay(snoozedUntil)} ·{' '}
          <button
            type="button"
            className="underline"
            disabled={pending}
            onClick={() => start(async () => void (await unsnoozePerson(personId)))}
          >
            Wake
          </button>
        </span>
      ) : (
        <SnoozeMenu
          onPick={(key, until) => {
            setError(null);
            onOptimistic?.(true);
            const label = `Snoozed until ${shortDay(until)}`;
            const outcome = outbox().submit<string>('snoozePerson', [personId, key], label);
            const takeBack = () =>
              start(async () => {
                onOptimistic?.(false);
                const err = await undoSubmitted(outcome, () => unsnoozePerson(personId));
                if (err) {
                  setError(err);
                  onOptimistic?.(true);
                }
              });
            undo.show(label, takeBack);
            start(async () => {
              const res = await outcome;
              if (!res.ok) {
                undo.clear();
                onOptimistic?.(false);
                setError(res.error);
                return;
              }
              if (res.queued) {
                undo.show(`${label} · will sync`, takeBack);
                return;
              }
              if (res.value !== until) undo.show(`Snoozed until ${shortDay(res.value)}`, takeBack);
              onSnoozed?.(res.value);
            });
          }}
        />
      )}
      {undo.node}
      {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
    </span>
  );
}

/** Pick a circle; saves as soon as it changes. */
export function CirclePicker({
  personId,
  circleId,
  circles,
}: {
  personId: string;
  circleId: string | null;
  circles: { id: string; name: string; cadenceDays: number | null }[];
}) {
  const [pending, start] = useTransition();
  return (
    <select
      aria-label="Circle"
      defaultValue={circleId ?? ''}
      disabled={pending}
      onChange={(e) => {
        const v = e.target.value;
        start(async () => void (await setCircle(personId, v || null)));
      }}
      className="rounded-full border border-neutral-300 bg-transparent py-0.5 pl-2 pr-6 text-xs dark:border-neutral-700"
    >
      <option value="">No circle</option>
      {circles.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export interface ReminderView {
  id: string;
  title: string;
  dueOn: string;
  repeat: string;
  person?: { id: string; name: string } | null;
}

function dueLabel(dueOn: string, today: string | null) {
  if (!today) return dueOn;
  if (dueOn === today) return 'Today';
  if (dueOn === addDays(today, 1)) return 'Tomorrow';
  if (dueOn === addDays(today, -1)) return 'Yesterday';
  return shortDay(dueOn);
}

/** A reminder row: tick it off, snooze it, or delete it, each with Undo where it makes sense. */
export function ReminderItem({
  reminder: r,
  showPerson = true,
}: {
  reminder: ReminderView;
  showPerson?: boolean;
}) {
  const [pending, start] = useTransition();
  const [hidden, setHidden] = useState<{ text: string; undo?: () => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayIn()), []);
  const personId = r.person?.id ?? null;
  const late = today && r.dueOn < today;

  /** Hide the row now, save in the background, and put it back if the save is refused. */
  const act = <T,>(
    kind: 'completeReminder' | 'snoozeReminder' | 'deleteReminder',
    args: unknown[],
    text: string,
    opts: {
      undoWith?: (value: T | undefined) => Promise<unknown>;
      doneText?: (value: T) => string;
    } = {},
  ) => {
    setError(null);
    const outcome = outbox().submit<T>(kind, args, `${text}: ${r.title}`);
    const takeBack = opts.undoWith
      ? () =>
          start(async () => {
            setHidden(null);
            const err = await undoSubmitted(outcome, opts.undoWith!);
            if (err) {
              setError(err);
              setHidden({ text });
            }
          })
      : undefined;
    setHidden({ text, undo: takeBack });
    start(async () => {
      const res = await outcome;
      if (!res.ok) {
        setHidden(null);
        setError(res.error);
        return;
      }
      if (res.queued) setHidden({ text: `${text} · will sync`, undo: takeBack });
      else if (opts.doneText) setHidden({ text: opts.doneText(res.value), undo: takeBack });
    });
  };

  if (hidden) {
    return (
      <li className="flex items-center gap-2 py-1.5 text-sm text-neutral-500">
        <span className="line-through">{r.title}</span>
        <span className="text-xs">{hidden.text}</span>
        {hidden.undo ? (
          <button type="button" className="text-xs font-medium underline" onClick={hidden.undo}>
            Undo
          </button>
        ) : null}
      </li>
    );
  }

  return (
    <li
      id={r.id}
      className="flex scroll-mt-20 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm"
    >
      <button
        type="button"
        aria-label={`Done: ${r.title}`}
        title="Done"
        disabled={pending}
        className="h-4 w-4 shrink-0 rounded border border-neutral-400 hover:bg-emerald-100 dark:hover:bg-emerald-900"
        onClick={() =>
          act<string | null>('completeReminder', [r.id, personId], 'Done', {
            doneText: (spawned) => (spawned ? 'Done, next one scheduled' : 'Done'),
            undoWith: (spawned) => reopenReminderAction(r.id, spawned ?? null, personId),
          })
        }
      />
      <span className="min-w-0 flex-1 basis-40">
        {r.title}
        {showPerson && r.person ? (
          <>
            {' · '}
            <Link
              href={`/people/${r.person.id}`}
              className="text-neutral-500 underline decoration-neutral-400/50 underline-offset-2 hover:decoration-current"
            >
              {r.person.name}
            </Link>
          </>
        ) : null}
        {r.repeat !== 'none' ? (
          <span className="text-neutral-500 dark:text-neutral-400"> · {r.repeat}</span>
        ) : null}
        {error ? (
          <span className="block text-xs text-red-600 dark:text-red-400">{error}</span>
        ) : null}
      </span>
      <span className={`text-xs ${late ? 'text-rose-600 dark:text-rose-400' : 'text-neutral-500'}`}>
        {dueLabel(r.dueOn, today)}
      </span>
      <SnoozeMenu
        disabled={pending}
        onPick={(key, until) =>
          act<string>('snoozeReminder', [r.id, key, personId], `Snoozed until ${shortDay(until)}`, {
            doneText: (day) => `Snoozed until ${shortDay(day)}`,
          })
        }
      />
      <button
        type="button"
        aria-label="Delete reminder"
        title="Delete"
        className="px-1 text-neutral-500 dark:text-neutral-400 hover:text-red-600"
        onClick={() => act('deleteReminder', [r.id, personId], 'Deleted')}
      >
        ×
      </button>
    </li>
  );
}

/** "Remind me to …" with one-tap days and an optional repeat. `collapsed` starts as a link. */
export function AddReminderForm({
  personId,
  collapsed = false,
}: {
  personId?: string | null;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(!collapsed);
  const [pending, start] = useTransition();
  const [title, setTitle] = useState('');
  const [today, setToday] = useState<string | null>(null);
  const [day, setDay] = useState('');
  const [repeat, setRepeat] = useState<'none' | 'weekly' | 'monthly' | 'yearly'>('none');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    const t = todayIn();
    setToday(t);
    setDay(addDays(t, 7));
  }, []);
  const quick = today
    ? [
        { label: 'Tomorrow', day: addDays(today, 1) },
        { label: 'In a week', day: addDays(today, 7) },
        { label: 'In 2 weeks', day: addDays(today, 14) },
        { label: 'In a month', day: addMonths(today, 1) },
      ]
    : [];
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline dark:hover:text-neutral-100"
      >
        + Add a reminder
      </button>
    );
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const input = { personId, title, dueOn: day, repeat };
        // Clear at once; put it back if the save is refused.
        setError(null);
        setSaved(null);
        setTitle('');
        setRepeat('none');
        start(async () => {
          const res = await outbox().submit('addReminder', [input], `Reminder: ${input.title}`);
          if (!res.ok) {
            setTitle(input.title);
            setRepeat(input.repeat);
            return setError(res.error);
          }
          setSaved(
            res.queued ? 'Saved on this device. It will sync when you’re back online.' : null,
          );
        });
      }}
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        autoFocus={collapsed}
        placeholder="Remind me to…"
        aria-label="Reminder"
        className={inputClass}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        {quick.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => setDay(q.day)}
            className={`${chip} ${day === q.day ? '!border-accent-700 !bg-accent-700 !text-white' : ''}`}
          >
            {q.label}
          </button>
        ))}
        <input
          type="date"
          value={day}
          min={today ?? undefined}
          onChange={(e) => setDay(e.target.value)}
          aria-label="Day"
          className={`${inputClass} w-auto py-1 text-xs`}
        />
        <select
          value={repeat}
          onChange={(e) => setRepeat(e.target.value as typeof repeat)}
          aria-label="Repeat"
          className={`${inputClass} w-auto py-1 text-xs`}
        >
          <option value="none">Once</option>
          <option value="weekly">Every week</option>
          <option value="monthly">Every month</option>
          <option value="yearly">Every year</option>
        </select>
      </div>
      {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      {saved ? (
        <p role="status" className="text-sm text-neutral-500">
          {saved}
        </p>
      ) : null}
      <button type="submit" disabled={!title.trim()} className={buttonClass}>
        {pending ? 'Saving…' : 'Add reminder'}
      </button>
    </form>
  );
}

/**
 * Keeps rows on screen after they drop out of the server's list (logged,
 * snoozed, done), so their Undo stays reachable until the next visit.
 */
function useSticky<T extends { id: string }>(items: T[]): { item: T; stale: boolean }[] {
  const [seen, setSeen] = useState<T[]>(items);
  useEffect(() => {
    setSeen((old) => {
      const fresh = new Map(items.map((i) => [i.id, i]));
      const kept = old.map((o) => fresh.get(o.id) ?? o);
      const known = new Set(old.map((o) => o.id));
      return [...kept, ...items.filter((i) => !known.has(i.id))];
    });
  }, [items]);
  const live = new Set(items.map((i) => i.id));
  return seen.map((item) => ({ item, stale: !live.has(item.id) }));
}

/** Who's due, each with one-tap Called / Texted / Met and Snooze. */
export function DueList({ people, empty }: { people: DuePerson[]; empty?: React.ReactNode }) {
  const rows = useSticky(people);
  // Rows dimmed the moment you tap, before the server has answered.
  const [doneNow, setDoneNow] = useState<ReadonlySet<string>>(new Set());
  const mark = (id: string) => (done: boolean) =>
    setDoneNow((s) => {
      const next = new Set(s);
      if (done) next.add(id);
      else next.delete(id);
      return next;
    });
  if (rows.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
      {rows.map(({ item: p, stale: gone }) => {
        const stale = gone || doneNow.has(p.id);
        return (
          <li
            key={p.id}
            className={`flex flex-col gap-2 py-3 transition-opacity sm:flex-row sm:items-center ${stale ? 'opacity-60' : ''}`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <HealthDot health={stale ? 'ok' : p.health} />
                <Link href={`/people/${p.id}`} className="font-medium hover:underline">
                  {p.name}
                </Link>
                <CircleBadge circle={p.circle} />
              </div>
              <p className="mt-0.5 text-xs text-neutral-500">
                {p.lastTouchAt
                  ? `Last in touch ${timeAgo(new Date(p.lastTouchAt))}`
                  : 'No touches logged yet'}
                {p.dueInDays < 0 ? ` · ${-p.dueInDays} days overdue` : ''}
                {p.openPoints > 0
                  ? ` · ${p.openPoints} thing${p.openPoints === 1 ? '' : 's'} to bring up`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <LogTouchButtons personId={p.id} onOptimistic={mark(p.id)} />
              <PersonSnooze personId={p.id} onOptimistic={mark(p.id)} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ReminderList({
  reminders,
  showPerson = true,
  empty,
}: {
  reminders: ReminderView[];
  showPerson?: boolean;
  empty?: React.ReactNode;
}) {
  const rows = useSticky(reminders);
  if (rows.length === 0) return empty ? <Empty>{empty}</Empty> : null;
  return (
    <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
      {rows.map(({ item }) => (
        <ReminderItem key={item.id} reminder={item} showPerson={showPerson} />
      ))}
    </ul>
  );
}
