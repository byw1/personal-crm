'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { fitLabel, shortDay, snoozePresets } from '@crm/core/shared';
import {
  applyAllCadencesAction,
  applyCadenceAction,
  dismissCadenceAction,
  evenOutAction,
  findLoopsWithClaudeAction,
  remindLoopAction,
  resolveLoopAction,
} from '@/server/loop-actions';
import { useToast } from './shell/toast';
import { Empty, Spinner, accentButtonClass, linkButtonClass, quietButtonClass } from './ui';

/**
 * The smarter daily loop's pieces on Today, a person's page and Circles:
 * open loops, the "even out" card and cadence suggestions.
 */

const small = 'px-2.5 py-1 text-xs';

// ─── Open loops ───────────────────────────────────────────────────────────────

export interface LoopView {
  id: string;
  title: string;
  quote: string;
  dueOn: string | null;
  /** The day "Remind me" picks: the promised day, or three days out. */
  remindOn: string;
  foundBy: 'rules' | 'ai';
  sourceKind: 'note' | 'touch';
  person: { id: string; name: string } | null;
}

export function OpenLoops({
  loops,
  today,
  showPerson = true,
  empty,
}: {
  loops: LoopView[];
  today: string;
  showPerson?: boolean;
  empty?: React.ReactNode;
}) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const shown = loops.filter((l) => !gone.has(l.id));
  if (!shown.length) return empty ? <Empty>{empty}</Empty> : null;
  return (
    <ul className="divide-y divide-neutral-100 dark:divide-neutral-800" data-testid="open-loops">
      {shown.map((l) => (
        <LoopRow
          key={l.id}
          loop={l}
          today={today}
          showPerson={showPerson}
          onGone={() => setGone((s) => new Set(s).add(l.id))}
          onBack={() =>
            setGone((s) => {
              const n = new Set(s);
              n.delete(l.id);
              return n;
            })
          }
        />
      ))}
    </ul>
  );
}

function LoopRow({
  loop: l,
  today,
  showPerson,
  onGone,
  onBack,
}: {
  loop: LoopView;
  today: string;
  showPerson: boolean;
  onGone: () => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => ReturnType<typeof remindLoopAction>) =>
    start(async () => {
      onGone();
      try {
        const r = await fn();
        toast.show(r);
        router.refresh();
      } catch {
        onBack();
        toast.show({ message: 'That didn’t work. Try again.' });
      }
    });
  const presets = snoozePresets(today).filter((p) => p.until !== l.remindOn);
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{l.title}</div>
        <p className="mt-0.5 text-xs text-neutral-500">
          {showPerson && l.person ? (
            <>
              <Link href={`/people/${l.person.id}`} className="hover:underline">
                {l.person.name}
              </Link>
              {' · '}
            </>
          ) : null}
          {l.dueOn ? `promised for ${l.dueOn <= today ? 'today' : shortDay(l.dueOn)} · ` : ''}
          from a {l.sourceKind === 'note' ? 'note' : 'touch log'}
          {l.foundBy === 'ai' ? ' · found by Claude' : ''}
        </p>
        <p className="mt-1 line-clamp-2 text-xs italic text-neutral-500">“{l.quote}”</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={pending}
          className={`${quietButtonClass} ${small}`}
          onClick={() => run(() => remindLoopAction(l.id))}
        >
          Remind me {l.remindOn === today ? 'today' : shortDay(l.remindOn).replace(/^\w+, /, '')}
        </button>
        <select
          aria-label={`Remind me another day about: ${l.title}`}
          disabled={pending}
          value=""
          onChange={(e) => {
            const day = e.target.value;
            if (day) run(() => remindLoopAction(l.id, day));
          }}
          className="rounded-[9px] border border-neutral-200 bg-white px-1.5 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
        >
          <option value="">Other day…</option>
          {presets.map((p) => (
            <option key={p.key} value={p.until}>
              {p.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={pending}
          className={`${quietButtonClass} ${small}`}
          onClick={() => run(() => resolveLoopAction(l.id, 'done'))}
        >
          Done
        </button>
        <button
          type="button"
          disabled={pending}
          className={`${linkButtonClass} px-1 text-xs`}
          onClick={() => run(() => resolveLoopAction(l.id, 'dismissed'))}
        >
          Not a promise
        </button>
      </div>
    </li>
  );
}

/** "Look for more with Claude": reads the last two weeks of notes. */
export function ClaudeLoopsButton() {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:underline"
      onClick={() =>
        start(async () => {
          const r = await findLoopsWithClaudeAction();
          toast.show({
            message: r.error
              ? r.error
              : r.added
                ? `Claude found ${r.added} more.`
                : 'Claude found nothing new.',
          });
          router.refresh();
        })
      }
    >
      {pending ? <Spinner className="h-3 w-3" /> : '✨'} Look for more with Claude
    </button>
  );
}

// ─── Even out the load ────────────────────────────────────────────────────────

export function EvenOutCard({
  dueToday,
  perDay,
  lastDay,
}: {
  dueToday: number;
  perDay: number;
  lastDay: string;
}) {
  const toast = useToast();
  const router = useRouter();
  const [n, setN] = useState(perDay);
  const [pending, start] = useTransition();
  return (
    <div
      data-testid="even-out"
      className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm sm:flex-row sm:items-center dark:border-amber-900/60 dark:bg-amber-950/30"
    >
      <p className="flex-1">
        <span className="font-medium">{dueToday} check-ins are due today.</span> Spread them out so
        each day has about{' '}
        <select
          aria-label="Check-ins a day"
          value={n}
          onChange={(e) => setN(Number(e.target.value))}
          className="rounded border border-amber-300 bg-white px-1 py-0.5 dark:border-amber-800 dark:bg-neutral-900"
        >
          {[2, 3, 4, 5, 6, 8, 10].map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        ? The most overdue stay today
        {n === perDay ? `; the last ones land ${shortDay(lastDay)}` : ''}.
      </p>
      <button
        type="button"
        disabled={pending}
        className={accentButtonClass}
        onClick={() =>
          start(async () => {
            const r = await evenOutAction(n);
            toast.show(r);
            router.refresh();
          })
        }
      >
        {pending ? <Spinner /> : null}
        Even out
      </button>
    </div>
  );
}

// ─── Cadences that fit ────────────────────────────────────────────────────────

export interface CadenceFitView {
  personId: string;
  name: string;
  days: number;
  usualGap: number;
  touches: number;
  current: number | null;
  direction: 'new' | 'tighter' | 'looser';
}

const gapWords = (d: number) =>
  d < 14
    ? `${d} day${d === 1 ? '' : 's'}`
    : d < 60
      ? `${Math.round(d / 7)} weeks`
      : `${Math.round(d / 30)} months`;

export function cadenceFitSentence(s: CadenceFitView, who?: string): string {
  const name = who ?? 'You';
  const usual = `${name === 'You' ? 'You' : `You and ${name}`} usually talk every ${gapWords(s.usualGap)}`;
  if (s.direction === 'new' || !s.current) return `${usual}. Nudge ${fitLabel(s.days)}?`;
  return `${usual}, but the cadence says ${fitLabel(s.current)}. Change it to ${fitLabel(s.days)}?`;
}

/** One suggestion, for a person's page. */
export function CadenceFitNudge({ fit, firstName }: { fit: CadenceFitView; firstName: string }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <div
      data-testid="cadence-fit"
      className="mt-3 rounded-lg border border-accent-200 bg-accent-50 px-3 py-2 text-sm dark:border-accent-900 dark:bg-accent-950/40"
    >
      <p>{cadenceFitSentence(fit, firstName)}</p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={pending}
          className={`${quietButtonClass} ${small}`}
          onClick={() =>
            start(async () => {
              setHidden(true);
              toast.show(await applyCadenceAction(fit.personId, fit.days));
              router.refresh();
            })
          }
        >
          Use {fitLabel(fit.days)}
        </button>
        <button
          type="button"
          disabled={pending}
          className={`${linkButtonClass} text-xs`}
          onClick={() =>
            start(async () => {
              setHidden(true);
              toast.show(await dismissCadenceAction(fit.personId, fit.days));
            })
          }
        >
          Keep as is
        </button>
      </div>
    </div>
  );
}

/** The list on Circles, with "Use all". `fits` is the first few of `total`. */
export function CadenceFitList({ fits, total }: { fits: CadenceFitView[]; total: number }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const shown = fits.filter((f) => !gone.has(f.personId));
  const left = total - (fits.length - shown.length);
  if (!left) {
    return (
      <Empty>
        Every cadence matches how often you really talk. New suggestions show up here as you log
        touches.
      </Empty>
    );
  }
  const hide = (id: string) => setGone((s) => new Set(s).add(id));
  return (
    <div data-testid="cadence-fits">
      <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
        {shown.map((f) => (
          <li key={f.personId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <Link href={`/people/${f.personId}`} className="font-medium hover:underline">
                {f.name}
              </Link>
              <p className="text-xs text-neutral-500">
                Usually every {gapWords(f.usualGap)} ({f.touches} touches)
                {f.current ? ` · now ${fitLabel(f.current)}` : ' · no cadence now'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={pending}
                className={`${quietButtonClass} ${small}`}
                onClick={() =>
                  start(async () => {
                    hide(f.personId);
                    toast.show(await applyCadenceAction(f.personId, f.days));
                    router.refresh();
                  })
                }
              >
                Use {fitLabel(f.days)}
              </button>
              <button
                type="button"
                disabled={pending}
                className={`${linkButtonClass} px-1 text-xs`}
                onClick={() =>
                  start(async () => {
                    hide(f.personId);
                    toast.show(await dismissCadenceAction(f.personId, f.days));
                  })
                }
              >
                Keep
              </button>
            </div>
          </li>
        ))}
      </ul>
      {left > 1 ? (
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            disabled={pending}
            className={quietButtonClass}
            onClick={() =>
              start(async () => {
                toast.show(await applyAllCadencesAction());
                router.refresh();
              })
            }
          >
            Use all {left}
          </button>
          {left > shown.length ? (
            <span className="text-xs text-neutral-500">
              Showing {shown.length} of {left}.
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
