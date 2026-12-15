'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { contactHref, timeAgo } from '@crm/core/shared';
import { finishReview, quickLogTouch, snoozePersonPreset } from '@/server/checkin-actions';
import type { ReviewCard } from '@/server/model/today';
import { QUICK_TOUCHES, SnoozeMenu } from './check-in';
import { CircleBadge, HealthDot, buttonClass, quietButtonClass } from './ui';

type Outcome = 'done' | 'snoozed' | 'skipped';

const TOUCH_VERB: Record<string, string> = {
  meet: 'Met',
  call: 'Called',
  text: 'Texted',
  video: 'Video call',
  email: 'Emailed',
  social: 'Social',
  other: 'Touched base',
};

/**
 * Weekly review: one person at a time, with what you'd want before reaching
 * out, and three ways forward: done (log how), snooze, or skip.
 */
export function WeeklyReview({ queue: initial }: { queue: ReviewCard[] }) {
  // Keep the queue as it was when the review started; saving refreshes the page data.
  const [queue] = useState(initial);
  const [i, setI] = useState(0);
  const [results, setResults] = useState<Record<string, Outcome>>({});
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  const next = (id: string, outcome: Outcome) => {
    setResults((r) => ({ ...r, [id]: outcome }));
    setError(null);
    setI((n) => n + 1);
  };
  const back = () => setI((n) => Math.max(0, n - 1));

  if (queue.length === 0) {
    return (
      <Done
        title="Nobody is due"
        body="Everyone is within their cadence. Nice."
        counts={null}
        onFinish={() =>
          start(async () => {
            await finishReview();
            setFinished(true);
          })
        }
        finished={finished}
      />
    );
  }

  if (i >= queue.length) {
    const counts = { done: 0, snoozed: 0, skipped: 0 };
    for (const o of Object.values(results)) counts[o]++;
    return (
      <Done
        title="Review finished"
        body={`You went through ${queue.length} ${queue.length === 1 ? 'person' : 'people'}.`}
        counts={counts}
        finished={finished}
        onFinish={() =>
          start(async () => {
            await finishReview();
            setFinished(true);
          })
        }
        onBack={back}
      />
    );
  }

  const p = queue[i]!;
  const tel = p.phone ? contactHref('phone', p.phone) : null;
  const sms = p.phone ? `sms:${p.phone.replace(/[^\d+]/g, '')}` : null;
  const mail = p.email ? contactHref('email', p.email) : null;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="flex items-center justify-between text-sm text-neutral-500">
        <span>
          {i + 1} of {queue.length}
        </span>
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          <div
            className="h-full bg-neutral-900 transition-all dark:bg-neutral-100"
            style={{ width: `${(i / queue.length) * 100}%` }}
          />
        </div>
      </div>

      <article className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <header>
          <div className="flex items-center gap-2">
            <HealthDot health={p.health} />
            <Link href={`/people/${p.id}`} className="text-xl font-semibold hover:underline">
              {p.name}
            </Link>
            <CircleBadge circle={p.circle} />
          </div>
          <p className="mt-1 text-sm text-neutral-500">
            {p.lastTouch
              ? `${TOUCH_VERB[p.lastTouch.kind] ?? 'Touch'} ${timeAgo(p.lastTouch.at)}`
              : 'Never logged a touch'}
            {' · '}
            {p.dueInDays < 0
              ? `${-p.dueInDays} days overdue`
              : p.dueInDays === 0
                ? 'due today'
                : `due in ${p.dueInDays} days`}
          </p>
        </header>

        {p.lastTouch?.body ? (
          <blockquote className="border-l-2 border-neutral-300 pl-3 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">
            {p.lastTouch.body}
          </blockquote>
        ) : p.lastNote ? (
          <blockquote className="line-clamp-3 border-l-2 border-neutral-300 pl-3 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">
            {p.lastNote}
          </blockquote>
        ) : null}

        {p.points.length > 0 ? (
          <div className="rounded-md bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
            <p className="mb-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
              Bring up
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              {p.points.map((tp) => (
                <li key={tp.id}>{tp.body}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {tel || mail ? (
          <div className="flex flex-wrap gap-2 text-sm">
            {tel ? (
              <a href={tel} className={quietButtonClass}>
                📞 Call
              </a>
            ) : null}
            {sms ? (
              <a href={sms} className={quietButtonClass}>
                💬 Text
              </a>
            ) : null}
            {mail ? (
              <a href={mail} className={quietButtonClass}>
                ✉️ Email
              </a>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Done? Log how
          </p>
          <div className="flex flex-wrap gap-2">
            {QUICK_TOUCHES.map((t) => (
              <button
                key={t.kind}
                type="button"
                disabled={pending}
                className={buttonClass}
                onClick={() =>
                  start(async () => {
                    const res = await quickLogTouch(p.id, t.kind);
                    if (!res.ok) return setError(res.error);
                    next(p.id, 'done');
                  })
                }
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SnoozeMenu
              disabled={pending}
              onPick={(key) =>
                start(async () => {
                  const res = await snoozePersonPreset(p.id, key);
                  if (!res.ok) return setError(res.error);
                  next(p.id, 'snoozed');
                })
              }
            />
            <button
              type="button"
              disabled={pending}
              onClick={() => next(p.id, 'skipped')}
              className="rounded-full px-2.5 py-1 text-xs font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Skip
            </button>
          </div>
          {i > 0 ? (
            <button
              type="button"
              onClick={back}
              className="text-xs text-neutral-500 hover:underline"
            >
              ← Back
            </button>
          ) : null}
        </div>
        {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      </article>
      <p className="text-center text-xs text-neutral-500 dark:text-neutral-400">
        Snooze hides them until the day you pick. Skip leaves them due.
      </p>
    </div>
  );
}

function Done({
  title,
  body,
  counts,
  onFinish,
  onBack,
  finished,
}: {
  title: string;
  body: string;
  counts: Record<Outcome, number> | null;
  onFinish: () => void;
  onBack?: () => void;
  finished: boolean;
}) {
  return (
    <div className="mx-auto max-w-md space-y-4 rounded-xl border border-neutral-200 bg-white p-6 text-center dark:border-neutral-800 dark:bg-neutral-900">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="text-sm text-neutral-500">{body}</p>
      {counts ? (
        <dl className="grid grid-cols-3 gap-2 text-sm">
          {(['done', 'snoozed', 'skipped'] as const).map((k) => (
            <div key={k} className="rounded-lg bg-neutral-100 p-2 dark:bg-neutral-800">
              <dt className="text-xs capitalize text-neutral-500">{k}</dt>
              <dd className="text-lg font-semibold">{counts[k]}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {finished ? (
        <Link href="/" className={buttonClass}>
          Back to Today
        </Link>
      ) : (
        <div className="flex justify-center gap-2">
          {onBack ? (
            <button type="button" onClick={onBack} className={quietButtonClass}>
              ← Back
            </button>
          ) : null}
          <button type="button" onClick={onFinish} className={buttonClass}>
            Finish review
          </button>
        </div>
      )}
    </div>
  );
}
