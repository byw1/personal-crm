'use client';

import Link from 'next/link';
import { formatCount } from '@crm/core/shared';
import { undoAction } from '@/server/shell-actions';
import type { HistoryOutcome } from '@/server/data-actions';
import { useState, useTransition } from 'react';
import { buttonClass, quietButtonClass } from './ui';

const plural = (n: number, one: string, many = `${one}s`) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

/** What an import of past conversations did, with a way back. */
export function HistoryDone({
  result,
  onReset,
}: {
  result: Extract<HistoryOutcome, { ok: true }>;
  onReset: () => void;
}) {
  const [undone, setUndone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const parts = [
    result.touches && plural(result.touches, 'conversation'),
    result.notes && plural(result.notes, 'note'),
    result.people && plural(result.people, 'new person', 'new people'),
  ].filter(Boolean);
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 dark:border-emerald-900 dark:bg-emerald-950/40">
      <p className="font-medium" role="status">
        {undone ?? (parts.length ? `Added ${parts.join(', ')}.` : 'Nothing new to add.')}
      </p>
      {result.already && !undone ? (
        <p className="mt-1 text-sm">{formatCount(result.already)} were already here.</p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/people?sort=recent" className={buttonClass}>
          See people
        </Link>
        <button type="button" onClick={onReset} className={quietButtonClass}>
          Import more
        </button>
        {result.undo && !undone ? (
          <button
            type="button"
            disabled={pending}
            className={quietButtonClass}
            onClick={() =>
              start(async () => {
                const ok = await undoAction(result.undo!);
                setUndone(ok ? 'Taken back out.' : 'It’s too late to undo that here.');
              })
            }
          >
            {pending ? 'Undoing…' : 'Undo'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
