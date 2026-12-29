'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { timeAgo } from '@crm/core/shared';
import { dismissSuggestionAction } from '@/server/sync-actions';
import {
  applyCirclesAction,
  dismissWaitingAction,
  finishCaptureAction,
} from '@/server/messages-actions';
import { QuickCapture } from './quick-capture';
import { UndoButton, useToast } from './shell/toast';
import { buttonClass, quietButtonClass } from './ui';

const small = `${quietButtonClass} !px-2.5 !py-1 !text-xs`;

// ─── Waiting on you ───────────────────────────────────────────────────────────

export interface WaitingView {
  personId: string;
  name: string;
  at: string;
  kind: 'message' | 'missed_call';
  preview: string | null;
  address: string | null;
}

/** `sms:` opens Messages (on a Mac or iPhone) on that conversation. It sends nothing. */
function messagesLink(address: string | null): string | null {
  if (!address) return null;
  const v = address.includes('@') ? address.trim() : address.replace(/[^\d+]/g, '');
  return v ? `sms:${v}` : null;
}

export function WaitingList({ items }: { items: WaitingView[] }) {
  return (
    <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
      {items.map((w) => {
        const link = messagesLink(w.address);
        return (
          <li
            key={w.personId}
            data-nav-item
            className="flex flex-wrap items-start justify-between gap-3 py-3"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                <Link href={`/people/${w.personId}`} className="hover:underline">
                  {w.name}
                </Link>
                <span className="ml-2 text-xs font-normal text-neutral-500">
                  {w.kind === 'missed_call' ? 'Missed call' : 'Texted you'} ·{' '}
                  {timeAgo(new Date(w.at))}
                </span>
              </p>
              {w.preview ? (
                <p className="mt-0.5 truncate text-sm text-neutral-600 dark:text-neutral-300">
                  “{w.preview}”
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 gap-2">
              {link ? (
                <a href={link} className={small}>
                  {w.kind === 'missed_call' ? 'Text back' : 'Reply'}
                </a>
              ) : null}
              <UndoButton
                action={() => dismissWaitingAction(w.personId)}
                className={small}
                label={`Done with ${w.name}`}
              >
                Done
              </UndoButton>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ─── Texts to yourself ────────────────────────────────────────────────────────

export function CaptureSuggestion({
  id,
  text,
  at,
  ai,
}: {
  id: string;
  text: string;
  at: string | null;
  ai: boolean;
}) {
  const router = useRouter();
  return (
    <li data-nav-item className="space-y-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 text-xs text-neutral-500">
          You texted yourself{at ? ` ${timeAgo(new Date(at))}` : ''}. Check who it’s about, then
          save.
        </p>
        <UndoButton action={() => dismissSuggestionAction(id)} className={small}>
          Dismiss
        </UndoButton>
      </div>
      <QuickCapture
        ai={ai}
        initialText={text}
        onSaved={async (r) => {
          await finishCaptureAction(id, r.touchId);
          router.refresh();
        }}
      />
    </li>
  );
}

// ─── Circle suggestions ───────────────────────────────────────────────────────

export interface CircleMoveView {
  personId: string;
  name: string;
  fromName: string | null;
  why: string;
  /** Moving to a closer circle (or into one at all). */
  up: boolean;
}

export interface CircleGroupView {
  toId: string;
  toName: string;
  total: number;
  shown: CircleMoveView[];
  /** More people going the same way, moved together rather than listed. */
  rest: { up: number; down: number };
}

/** The tick for "and N more" in a group: one for moves closer, one for further out. */
const restKey = (toId: string, up: boolean) => `${toId}:${up ? 'up' : 'down'}`;

export function CircleMoves({ groups }: { groups: CircleGroupView[] }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  // Every tick box and how many people it moves.
  const boxes = useMemo(() => {
    const out = new Map<string, { n: number; up: boolean }>();
    for (const g of groups) {
      for (const m of g.shown) out.set(m.personId, { n: 1, up: m.up });
      if (g.rest.up) out.set(restKey(g.toId, true), { n: g.rest.up, up: true });
      if (g.rest.down) out.set(restKey(g.toId, false), { n: g.rest.down, up: false });
    }
    return out;
  }, [groups]);
  // Moves into a closer circle are ticked; moving someone further out is your call.
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set([...boxes].filter(([, b]) => b.up).map(([key]) => key)),
  );
  const all = [...boxes.keys()].every((key) => picked.has(key));
  const count = [...boxes].reduce((n, [key, b]) => n + (picked.has(key) ? b.n : 0), 0);
  const tick = (key: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });

  const apply = () =>
    start(async () => {
      const named = groups.flatMap((g) =>
        g.shown
          .filter((m) => picked.has(m.personId))
          .map((m) => ({ personId: m.personId, circleId: g.toId })),
      );
      const rest = groups.flatMap((g) =>
        [true, false]
          .filter((up) => g.rest[up ? 'up' : 'down'] && picked.has(restKey(g.toId, up)))
          .map((up) => ({ toId: g.toId, up })),
      );
      const shown = groups.flatMap((g) => g.shown.map((m) => m.personId));
      toast.show(await applyCirclesAction(named, rest, shown));
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass} disabled={pending || !count} onClick={apply}>
          {pending
            ? 'Moving…'
            : `Move ${count.toLocaleString('en-US')} ${count === 1 ? 'person' : 'people'}`}
        </button>
        <button
          type="button"
          className={small}
          onClick={() => setPicked(all ? new Set() : new Set(boxes.keys()))}
        >
          {all ? 'Untick all' : 'Tick all'}
        </button>
      </div>
      {groups.map((g) => (
        <section key={g.toId} aria-labelledby={`to-${g.toId}`}>
          <h2 id={`to-${g.toId}`} className="mb-1 text-sm font-semibold">
            Into {g.toName} · {g.total.toLocaleString('en-US')}
          </h2>
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {g.shown.map((m) => (
              <li key={m.personId} className="py-2">
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={picked.has(m.personId)}
                    onChange={(e) => tick(m.personId, e.target.checked)}
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{m.name}</span>
                    <span className="ml-2 text-xs text-neutral-500">
                      {m.fromName ? `from ${m.fromName}` : 'not in a circle yet'}
                    </span>
                    <span className="block text-xs text-neutral-500">{m.why}</span>
                  </span>
                </label>
              </li>
            ))}
            {[true, false].map((up) => {
              const n = g.rest[up ? 'up' : 'down'];
              const key = restKey(g.toId, up);
              return n ? (
                <li key={key} className="py-2">
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={picked.has(key)}
                      onChange={(e) => tick(key, e.target.checked)}
                    />
                    <span className="font-medium">
                      And {n.toLocaleString('en-US')} more moving {up ? 'closer' : 'further out'}
                    </span>
                  </label>
                </li>
              ) : null;
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
