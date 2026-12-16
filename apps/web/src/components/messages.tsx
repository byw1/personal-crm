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
  toId: string;
  toName: string;
  why: string;
  /** Moving to a closer circle (or into one at all). */
  up: boolean;
}

export function CircleMoves({ moves }: { moves: CircleMoveView[] }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  // Moves into a closer circle are ticked; moving someone further out is your call.
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(moves.filter((m) => m.up).map((m) => m.personId)),
  );
  const groups = useMemo(() => {
    const out = new Map<string, CircleMoveView[]>();
    for (const m of moves) out.set(m.toName, [...(out.get(m.toName) ?? []), m]);
    return [...out.entries()];
  }, [moves]);
  const all = picked.size === moves.length;

  const apply = () =>
    start(async () => {
      const chosen = moves
        .filter((m) => picked.has(m.personId))
        .map((m) => ({ personId: m.personId, circleId: m.toId }));
      const r = await applyCirclesAction(chosen);
      toast.show(r);
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={pending || !picked.size}
          onClick={apply}
        >
          {pending ? 'Moving…' : `Move ${picked.size} ${picked.size === 1 ? 'person' : 'people'}`}
        </button>
        <button
          type="button"
          className={small}
          onClick={() => setPicked(all ? new Set() : new Set(moves.map((m) => m.personId)))}
        >
          {all ? 'Untick all' : 'Tick all'}
        </button>
      </div>
      {groups.map(([to, list]) => (
        <section key={to} aria-labelledby={`to-${to}`}>
          <h2 id={`to-${to}`} className="mb-1 text-sm font-semibold">
            Into {to} · {list.length}
          </h2>
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {list.map((m) => (
              <li key={m.personId} className="py-2">
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={picked.has(m.personId)}
                    onChange={(e) =>
                      setPicked((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.add(m.personId);
                        else n.delete(m.personId);
                        return n;
                      })
                    }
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
          </ul>
        </section>
      ))}
    </div>
  );
}
