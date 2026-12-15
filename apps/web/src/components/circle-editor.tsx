'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { CADENCE_PRESETS } from '@crm/core/shared';
import { updateCircleAction } from '@/server/checkin-actions';
import { CircleDot, inputClass } from './ui';

/** One circle: rename it, or pick a preset cadence. Saves as you go. */
export function CircleEditor({
  circle,
  people,
}: {
  circle: { id: string; name: string; color: string; cadenceDays: number | null };
  people: number;
}) {
  const [pending, start] = useTransition();
  const [name, setName] = useState(circle.name);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = (patch: { name?: string; cadenceDays?: number | null }) =>
    start(async () => {
      const res = await updateCircleAction(circle.id, patch);
      setError(res.ok ? null : res.error);
      setSaved(res.ok);
      if (res.ok) setTimeout(() => setSaved(false), 1500);
    });
  const custom =
    circle.cadenceDays && !CADENCE_PRESETS.some((p) => p.days === circle.cadenceDays)
      ? circle.cadenceDays
      : null;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <CircleDot color={circle.color} />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() !== circle.name && save({ name })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          aria-label="Circle name"
          className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 font-medium hover:border-neutral-300 focus:border-neutral-900 focus:outline-none dark:hover:border-neutral-700"
        />
        <Link
          href={`/people?circle=${circle.id}`}
          className="shrink-0 text-xs text-neutral-500 hover:underline"
        >
          {people} {people === 1 ? 'person' : 'people'}
        </Link>
      </div>
      <select
        aria-label={`How often to check in with ${circle.name}`}
        defaultValue={circle.cadenceDays ?? ''}
        disabled={pending}
        onChange={(e) => save({ cadenceDays: e.target.value ? Number(e.target.value) : null })}
        className={`${inputClass} w-auto`}
      >
        {CADENCE_PRESETS.map((p) => (
          <option key={p.days} value={p.days}>
            {p.label}
          </option>
        ))}
        {custom ? <option value={custom}>Every {custom} days</option> : null}
        <option value="">No check-ins</option>
      </select>
      <span className="w-12 text-xs" aria-live="polite">
        {error ? (
          <span className="text-red-600 dark:text-red-400">{error}</span>
        ) : saved ? (
          <span className="text-emerald-600">Saved</span>
        ) : null}
      </span>
    </div>
  );
}
