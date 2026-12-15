'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import {
  dismissWelcomeAction,
  finishTourAction,
  loadSampleAction,
  removeSampleAction,
} from '@/server/onboarding-actions';
import { TwoStepButton } from './shell/two-step-button';
import { accentButtonClass, buttonClass, linkButtonClass, quietButtonClass } from './ui';

// ─── Sample people ───────────────────────────────────────────────────────────

/** "Load sample people", then (optionally) start the tour on Today. */
export function LoadSampleButton({
  className = quietButtonClass,
  children = 'Try it with sample people',
  thenTour = false,
}: {
  className?: string;
  children?: React.ReactNode;
  /** Go to Today and start the tour once they're in. */
  thenTour?: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={className}
        onClick={() =>
          start(async () => {
            const res = await loadSampleAction();
            if (!res.ok) return setError(res.error);
            setError(null);
            if (thenTour) router.push('/?tour=1');
            else router.refresh();
          })
        }
      >
        {pending ? 'Adding sample people…' : children}
      </button>
      {error ? <span className="text-xs text-red-600">{error}</span> : null}
    </>
  );
}

/** Takes the sample people (and only them) out for good. Two taps, no dialog. */
export function RemoveSampleButton({ className = quietButtonClass }: { className?: string }) {
  return (
    <TwoStepButton
      className={className}
      armedText="Tap again to remove them"
      action={async () => {
        await removeSampleAction();
        // A full reload: lists that keep just-handled rows on screen (Today's
        // due list) would otherwise go on showing people who are gone.
        window.location.reload();
      }}
    >
      Remove sample people
    </TwoStepButton>
  );
}

/** A slim line at the top of Today while the sample people are in. */
export function SampleBanner({ count }: { count: number }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
      <span>
        You’re looking at {count} sample {count === 1 ? 'person' : 'people'}. Click around, log
        touches, change anything. Remove them when you’re ready for your own.
      </span>
      <RemoveSampleButton className="text-sm font-medium underline-offset-2 hover:underline" />
    </div>
  );
}

// ─── Welcome card ────────────────────────────────────────────────────────────

/** First thing on Today for a new install: a tour, sample people, or your own. */
export function WelcomeCard({ empty, sampleLoaded }: { empty: boolean; sampleLoaded: boolean }) {
  const [hidden, setHidden] = useState(false);
  const [, start] = useTransition();
  if (hidden) return null;
  return (
    <section
      aria-label="Getting started"
      className="relative rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900"
    >
      <button
        type="button"
        aria-label="Hide getting started"
        className="absolute right-3 top-3 h-7 w-7 rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800"
        onClick={() => {
          setHidden(true);
          start(() => dismissWelcomeAction());
        }}
      >
        ×
      </button>
      <h2 className="font-semibold">Welcome. Here’s the one-minute version.</h2>
      <p className="mt-1 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
        Add the people you want to keep up with and put each in a circle. This page then tells you
        who’s due for a check-in, what you promised to do, and whose birthday is coming. Log a touch
        with one tap and the clock resets.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {empty && !sampleLoaded ? (
          <LoadSampleButton className={accentButtonClass} thenTour>
            Show me, with sample people
          </LoadSampleButton>
        ) : (
          <Link href="/?tour=1" className={accentButtonClass}>
            Take the tour
          </Link>
        )}
        {empty ? (
          <>
            <Link href="/import" className={quietButtonClass}>
              Import contacts
            </Link>
            <Link href="/people/new" className={quietButtonClass}>
              Add someone
            </Link>
          </>
        ) : null}
        <Link href="/help" className={linkButtonClass}>
          Help and shortcuts
        </Link>
      </div>
    </section>
  );
}

// ─── The tour ────────────────────────────────────────────────────────────────

interface Step {
  /** `data-tour` value to point at. Missing or hidden: the card sits in the middle. */
  target?: string;
  /** Narrow it down inside the target, e.g. the first row. Falls back to the target. */
  inner?: string;
  title: string;
  body: React.ReactNode;
}

const STEPS: Step[] = [
  {
    target: 'today',
    title: 'This is Today',
    body: 'Start here each day. It lists who’s due for a check-in (based on their circle), reminders that are due, and birthdays coming up.',
  },
  {
    target: 'due',
    inner: 'li',
    title: 'Log a touch',
    body: 'Talked to someone? Tap Called, Texted or Met. That logs a touch and resets their clock, so they leave this list until they’re due again. Not now? Snooze them.',
  },
  {
    target: 'quick-capture',
    title: 'Quick capture',
    body: (
      <>
        Type what happened in plain words, like <i>“Coffee with Maya, follow up in 2 weeks”</i>. It
        finds the person (or adds them), logs the touch and sets the reminder. Enter saves.
      </>
    ),
  },
  {
    target: 'palette',
    title: 'Search and jump anywhere',
    body: (
      <>
        Press <kbd className="rounded border px-1 font-sans text-xs">⌘K</kbd> (or tap Search on a
        phone) to find anyone, open any screen or run a command. Press{' '}
        <kbd className="rounded border px-1 font-sans text-xs">?</kbd> to see every shortcut.
      </>
    ),
  },
  {
    title: 'That’s it',
    body: (
      <>
        The Help page has the shortcuts, how to add an iPhone Shortcut, and how to reach this from
        your phone. You can take this tour again from there or from ⌘K.
      </>
    ),
  },
];

const PAD = 6;

/** The visible element for a step (the header and the phone tab bar can both carry one). */
function findTarget(step: Step): HTMLElement | null {
  if (!step.target) return null;
  const all = document.querySelectorAll<HTMLElement>(`[data-tour="${step.target}"]`);
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return (step.inner && el.querySelector<HTMLElement>(step.inner)) || el;
    }
  }
  return null;
}

/**
 * A short guided tour of Today. Runs when the URL has `?tour=1` (the welcome
 * card, Help and ⌘K link there), so it never pops up by surprise. Points at
 * elements marked `data-tour="…"`; a step whose element isn't on screen shows
 * its card in the middle instead. Esc ends it; arrow keys step through.
 */
export function Tour() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  // Only once hydrated: the card must answer keys and clicks as soon as it shows.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const active = mounted && params.get('tour') === '1';
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [cardH, setCardH] = useState(220);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = STEPS[i]!;

  const end = useCallback(() => {
    void finishTourAction();
    setI(0);
    const next = new URLSearchParams(params.toString());
    next.delete('tour');
    const q = next.toString();
    router.replace(q ? `${path}?${q}` : path, { scroll: false });
  }, [params, path, router]);

  // Find the step's element, bring it into view and track where it is.
  useLayoutEffect(() => {
    if (!active) return;
    const el = findTarget(step);
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const measure = () => {
      setView({ w: window.innerWidth, h: window.innerHeight });
      const e = findTarget(step);
      setRect(e ? e.getBoundingClientRect() : null);
      if (cardRef.current) setCardH(cardRef.current.offsetHeight);
    };
    measure();
    const t = setTimeout(measure, 350);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [active, step]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        end();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (i < STEPS.length - 1) setI(i + 1);
        else end();
      } else if (e.key === 'ArrowLeft' && i > 0) {
        setI(i - 1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, i, end]);

  if (!active) return null;

  const last = i === STEPS.length - 1;
  const cardW = Math.min(340, (view.w || 364) - 24);
  // Under the element if there's room, else above it, else pinned to the bottom.
  let cardStyle: React.CSSProperties;
  if (rect) {
    const gap = PAD + 10;
    const left = Math.max(12, Math.min(rect.left, view.w - cardW - 12));
    if (rect.bottom + gap + cardH + 12 <= view.h) {
      cardStyle = { top: rect.bottom + gap, left, width: cardW };
    } else if (rect.top - gap - cardH >= 12) {
      cardStyle = { top: rect.top - gap - cardH, left, width: cardW };
    } else {
      cardStyle = {
        bottom: 'calc(12px + env(safe-area-inset-bottom))',
        left: (view.w - cardW) / 2,
        width: cardW,
      };
    }
  } else {
    cardStyle = { top: '50%', left: '50%', width: cardW, transform: 'translate(-50%, -50%)' };
  }

  return (
    <div className="fixed inset-0 z-[60]" aria-live="polite">
      {/* Dim everything; the spotlight is a hole made with a huge shadow. */}
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-lg ring-2 ring-white/80 transition-all duration-200"
          style={{
            top: rect.top - PAD,
            left: rect.left - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)',
          }}
        />
      ) : (
        <div aria-hidden className="fixed inset-0 bg-black/45" />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        className="fixed rounded-xl bg-white p-4 shadow-2xl dark:bg-neutral-900"
        style={cardStyle}
      >
        <p className="text-xs text-neutral-500">
          {i + 1} of {STEPS.length}
        </p>
        <h2 id="tour-title" className="mt-0.5 font-semibold">
          {step.title}
        </h2>
        <div className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">{step.body}</div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" className={linkButtonClass} onClick={end}>
            {last ? 'Close' : 'Skip tour'}
          </button>
          <div className="flex gap-2">
            {i > 0 ? (
              <button type="button" className={quietButtonClass} onClick={() => setI(i - 1)}>
                Back
              </button>
            ) : null}
            {last ? (
              <Link href="/help" className={buttonClass} onClick={() => void finishTourAction()}>
                Open Help
              </Link>
            ) : (
              <button type="button" className={buttonClass} autoFocus onClick={() => setI(i + 1)}>
                Next
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
