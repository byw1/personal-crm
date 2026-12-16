'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { smsHref, timeAgo } from '@crm/core/shared';
import { snoozePersonPreset } from '@/server/checkin-actions';
import { aiDraftCheckIn } from '@/server/ai-actions';
import { retrySendAction, sendTextAction, undoSendAction } from '@/server/send-actions';
import type { OutboxItem, SendCard } from '@/server/model/outbox';
import {
  Avatar,
  CircleBadge,
  EmptyState,
  Spinner,
  accentButtonClass,
  inputClass,
  quietButtonClass,
} from './ui';

type Outcome = 'sent' | 'skipped' | 'snoozed';

/**
 * Send texts one person at a time. Each card shows who, why, what you last
 * talked about and a draft you can edit. Send (button, ⌘↵ or a swipe right)
 * sends exactly the text shown: through your Mac when that's on, otherwise
 * by opening Messages on this device. Skip (button or swipe left) moves on.
 * Every send has an Undo.
 */
export function SendTexts({
  cards,
  mode,
  ai,
  recent,
}: {
  cards: SendCard[];
  mode: 'mac' | 'device';
  ai: boolean;
  recent: OutboxItem[];
}) {
  const [queue] = useState(cards);
  const [i, setI] = useState(0);
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, Outcome>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  const [pending, start] = useTransition();
  const [drafting, setDrafting] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  const say = (text: string, undo?: () => void) => {
    clearTimeout(noticeTimer.current);
    setNotice({ text, undo });
    noticeTimer.current = setTimeout(() => setNotice(null), 10_000);
  };

  const card = queue[i];
  const body = card ? (bodies[card.personId] ?? card.body) : '';
  const setBody = (v: string) => card && setBodies((b) => ({ ...b, [card.personId]: v }));

  const advance = (id: string, outcome: Outcome) => {
    setResults((r) => ({ ...r, [id]: outcome }));
    setError(null);
    setI((n) => n + 1);
  };

  /** Send what's on the card. In device mode the caller has already opened Messages. */
  const send = () => {
    if (!card || !card.to || !body.trim() || pending) return;
    const c = card;
    const index = i;
    start(async () => {
      const res = await sendTextAction({
        personId: c.personId,
        body,
        to: c.to,
        draftId: c.draftId,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      advance(c.personId, 'sent');
      const undo = () =>
        start(async () => {
          const u = await undoSendAction(res.value.id, c.personId);
          if (!u.ok) return say(u.error);
          setResults((r) => {
            const { [c.personId]: _, ...rest } = r;
            return rest;
          });
          setI(index);
          say(`Took back the text to ${c.firstName}.`);
        });
      say(
        res.value.via === 'mac'
          ? `Sending to ${c.firstName} from your Mac in a few seconds.`
          : `Logged a text to ${c.firstName}.`,
        undo,
      );
    });
  };

  const skip = () => {
    if (!card) return;
    advance(card.personId, 'skipped');
  };

  const snooze = () => {
    if (!card) return;
    const c = card;
    start(async () => {
      const res = await snoozePersonPreset(c.personId, 'next-week');
      if (!res.ok) return setError(res.error);
      advance(c.personId, 'snoozed');
      say(`Snoozed ${c.firstName} until next week.`);
    });
  };

  const redraft = () => {
    if (!card) return;
    const c = card;
    setDrafting(true);
    setError(null);
    void aiDraftCheckIn(c.personId).then((res) => {
      setDrafting(false);
      if (res.ok) setBodies((b) => ({ ...b, [c.personId]: res.value }));
      else setError(res.error);
    });
  };

  /** Device mode: open Messages now, inside the tap, then log it. */
  const openMessages = () => {
    if (!card?.to || !body.trim()) return;
    window.location.href = smsHref(card.to, body.trim());
    send();
  };

  const sendNow = () => (mode === 'device' ? openMessages() : send());

  // Keyboard: ⌘/Ctrl+Enter sends; Escape skips (outside the text box too).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        sendNow();
      } else if (
        e.key === 'ArrowLeft' &&
        !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault();
        skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!queue.length) {
    return (
      <>
        <EmptyState
          title="Nobody to text right now"
          action={
            <Link href="/" className={quietButtonClass}>
              Back to Today
            </Link>
          }
        >
          Everyone is within their cadence. Birthdays and your week plan’s texts show up here on
          their day.
        </EmptyState>
        <Recent items={recent} />
      </>
    );
  }

  if (!card) {
    const counts = { sent: 0, skipped: 0, snoozed: 0 };
    for (const o of Object.values(results)) counts[o]++;
    return (
      <div className="space-y-4">
        <div className="mx-auto max-w-xl rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-card dark:border-neutral-800 dark:bg-neutral-950">
          <p className="text-3xl" aria-hidden>
            ✓
          </p>
          <h2 className="mt-2 text-lg font-semibold">All caught up</h2>
          <p className="mt-1 text-sm text-neutral-500">
            {counts.sent} sent · {counts.snoozed} snoozed · {counts.skipped} skipped
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <button type="button" className={quietButtonClass} onClick={() => setI(0)}>
              Go through again
            </button>
            <Link href="/" className={accentButtonClass}>
              Back to Today
            </Link>
          </div>
          {notice ? <Notice notice={notice} /> : null}
        </div>
        <Recent items={recent} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="mx-auto max-w-xl text-center text-xs text-neutral-500" aria-live="polite">
        {i + 1} of {queue.length}
      </p>
      <SwipeCard
        key={card.personId}
        onSwipeRight={card.to && body.trim() ? sendNow : undefined}
        onSwipeLeft={skip}
      >
        <div className="flex items-start gap-3">
          <Avatar initials={card.initials} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/people/${card.personId}`} className="font-semibold hover:underline">
                {card.name}
              </Link>
              <CircleBadge circle={card.circle} />
            </div>
            <p className="text-xs text-neutral-500">
              {card.reason}
              {card.lastTouchAt ? ` · last in touch ${timeAgo(new Date(card.lastTouchAt))}` : ''}
            </p>
          </div>
        </div>

        {card.lastNote || card.points.length ? (
          <div className="mt-3 space-y-1 rounded-lg bg-neutral-50 p-3 text-xs text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">
            {card.lastNote ? <p className="line-clamp-3">Last note: {card.lastNote}</p> : null}
            {card.points.map((p) => (
              <p key={p}>• {p}</p>
            ))}
          </div>
        ) : null}

        <label className="mt-3 block">
          <span className="sr-only">Text to {card.firstName}</span>
          <textarea
            className={`${inputClass} min-h-28 resize-y`}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={2000}
          />
        </label>
        <p className="mt-1 text-xs text-neutral-500">
          {card.to ? (
            <>
              To {card.to} ·{' '}
              {mode === 'mac' ? 'sends from Messages on your Mac' : 'opens Messages on this device'}
            </>
          ) : (
            <>
              No phone number on file.{' '}
              <Link href={`/people/${card.personId}`} className="underline">
                Add one
              </Link>
            </>
          )}
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className={quietButtonClass} onClick={skip} disabled={pending}>
            ← Skip
          </button>
          <button type="button" className={quietButtonClass} onClick={snooze} disabled={pending}>
            Snooze a week
          </button>
          {ai ? (
            <button
              type="button"
              className={quietButtonClass}
              onClick={redraft}
              disabled={drafting || pending}
            >
              {drafting ? <Spinner /> : '✦'} Rewrite
            </button>
          ) : null}
          <span className="flex-1" />
          {mode === 'device' && card.to && body.trim() ? (
            <a
              href={smsHref(card.to, body.trim())}
              className={accentButtonClass}
              onClick={() => send()}
              aria-disabled={pending}
            >
              Send →
            </a>
          ) : (
            <button
              type="button"
              className={accentButtonClass}
              onClick={send}
              disabled={pending || !card.to || !body.trim()}
            >
              {pending ? <Spinner /> : null} Send →
            </button>
          )}
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </SwipeCard>
      {notice ? <Notice notice={notice} /> : null}
      <p className="mx-auto hidden max-w-xl text-center text-xs text-neutral-500 sm:block">
        ⌘↵ send · ← skip · swipe the card on a phone
      </p>
      <Recent items={recent} />
    </div>
  );
}

function Notice({ notice }: { notice: { text: string; undo?: () => void } }) {
  return (
    <p
      role="status"
      className="mx-auto flex max-w-xl items-center justify-center gap-2 text-sm text-emerald-700 dark:text-emerald-400"
    >
      {notice.text}
      {notice.undo ? (
        <button type="button" className="font-medium underline" onClick={notice.undo}>
          Undo
        </button>
      ) : null}
    </p>
  );
}

/**
 * A card you can drag sideways on a touch screen. Past a third of its width
 * a release counts as the swipe; less springs back. Drags that start in the
 * text box or on a button are ignored, so typing and tapping work as usual.
 */
function SwipeCard({
  children,
  onSwipeLeft,
  onSwipeRight,
}: {
  children: React.ReactNode;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
}) {
  const [dx, setDx] = useState(0);
  const drag = useRef<{ x: number; y: number; id: number; horizontal: boolean | null } | null>(
    null,
  );
  const ref = useRef<HTMLDivElement>(null);

  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('textarea,input,button,a')) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, horizontal: null };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const mx = e.clientX - d.x;
    const my = e.clientY - d.y;
    if (d.horizontal === null && Math.abs(mx) + Math.abs(my) > 8) {
      d.horizontal = Math.abs(mx) > Math.abs(my);
      if (d.horizontal) ref.current?.setPointerCapture(e.pointerId);
    }
    if (d.horizontal) setDx(mx);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.horizontal) return setDx(0);
    const w = ref.current?.offsetWidth ?? 300;
    if (dx > w / 3 && onSwipeRight) onSwipeRight();
    else if (dx < -w / 3 && onSwipeLeft) onSwipeLeft();
    setDx(0);
  };

  const tint = dx > 40 ? 'ring-2 ring-emerald-400' : dx < -40 ? 'ring-2 ring-neutral-400' : '';
  return (
    <div
      ref={ref}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      style={{
        transform: dx ? `translateX(${dx}px) rotate(${dx / 40}deg)` : undefined,
        transition: dx ? 'none' : 'transform 180ms ease',
        touchAction: 'pan-y',
      }}
      className={`relative mx-auto max-w-xl rounded-2xl border border-neutral-200 bg-white p-5 shadow-card dark:border-neutral-800 dark:bg-neutral-950 ${tint}`}
      data-testid="send-card"
    >
      {dx > 40 ? (
        <span className="absolute right-4 top-4 rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">
          Send
        </span>
      ) : dx < -40 ? (
        <span className="absolute left-4 top-4 rounded-full bg-neutral-600 px-2 py-0.5 text-xs font-semibold text-white">
          Skip
        </span>
      ) : null}
      {children}
    </div>
  );
}

const STATUS: Record<OutboxItem['status'], string> = {
  draft: 'Draft',
  queued: 'Waiting to send',
  sending: 'Sending…',
  sent: 'Sent',
  failed: 'Didn’t send',
  cancelled: 'Cancelled',
};

/** Texts sent or waiting lately, with Retry on failed ones. */
function Recent({ items }: { items: OutboxItem[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!items.length) return null;
  return (
    <section className="mx-auto max-w-xl pt-4">
      <h2 className="mb-2 text-[13px] font-medium">Recent texts</h2>
      <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white text-sm dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-950">
        {items.map((t) => (
          <li key={t.id} className="flex items-start gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <Link href={`/people/${t.personId}`} className="font-medium hover:underline">
                {t.name}
              </Link>
              <p className="truncate text-neutral-500">{t.body}</p>
              {t.error ? <p className="text-xs text-red-600 dark:text-red-400">{t.error}</p> : null}
            </div>
            <span
              className={`shrink-0 text-xs ${t.status === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-neutral-500'}`}
            >
              {STATUS[t.status]}
              {t.status === 'sent' ? ` ${timeAgo(new Date(t.at))}` : ''}
            </span>
            {t.status === 'failed' ? (
              <button
                type="button"
                className="shrink-0 text-xs font-medium underline"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await retrySendAction(t.id);
                    setError(r.ok ? null : r.error);
                  })
                }
              >
                Retry
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {error ? <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </section>
  );
}
