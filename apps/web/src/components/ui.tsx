import Link from 'next/link';
import type { TouchHealth } from '@crm/core/shared';

/**
 * Shared look: inputs, buttons, sections, empty and loading states. Plain
 * Tailwind on the brand tokens (warm stone neutrals, Ember accent), light and
 * dark. New screens should build from these rather than raw classes.
 */

export const inputClass =
  'block w-full rounded-[9px] border border-neutral-200 bg-white px-3 py-2 text-base shadow-card outline-none transition-[border-color,box-shadow] sm:text-sm placeholder:text-neutral-400 focus:border-accent-500 focus:ring-4 focus:ring-accent-500/15 focus-visible:ring-offset-0 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-accent-400 dark:focus:ring-accent-400/20';

export const buttonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-gradient-to-b from-neutral-800 to-neutral-950 px-3.5 py-2 text-sm font-medium text-white shadow-gloss transition-[filter,transform] hover:brightness-125 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 dark:from-white dark:to-neutral-200 dark:text-neutral-950 dark:shadow-[inset_0_1px_0_0_rgb(255_255_255/0.6),0_0_0_1px_rgb(255_255_255/0.9)] dark:hover:brightness-95';

export const quietButtonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-[9px] border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium shadow-card transition-[background-color,border-color,transform] hover:border-neutral-400 hover:bg-neutral-50 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-neutral-600 dark:hover:bg-neutral-800';

/** The one call to action on a screen: Ember. */
export const accentButtonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-gradient-to-b from-accent-600 to-accent-700 px-3.5 py-2 text-sm font-medium text-white shadow-gloss-accent transition-[filter,transform] hover:brightness-110 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 [text-shadow:0_1px_0_rgb(0_0_0/0.12)]';

/** A pill you pick from a row (touch type, snooze length). `on` is the chosen one. */
export const chipClass = (on: boolean) =>
  `rounded-full border px-3 py-1 text-sm transition-[background-color,border-color,color,transform] active:scale-[0.97] ${
    on
      ? 'border-accent-700 bg-accent-700 text-white shadow-card'
      : 'border-neutral-300 bg-white hover:border-neutral-400 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-neutral-600 dark:hover:bg-neutral-800'
  }`;

export const linkButtonClass =
  'text-sm text-neutral-500 underline-offset-2 transition-colors hover:text-neutral-900 hover:underline dark:hover:text-neutral-100';

export function Section({
  title,
  action,
  children,
  className = '',
  id,
}: {
  id?: string;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={`scroll-mt-24 rounded-2xl border border-neutral-200 bg-neutral-100/80 p-1 dark:border-neutral-800 dark:bg-neutral-900/60 ${className}`}
    >
      {/* A soft grey tray with its label, holding a white card. */}
      <div className="flex min-h-8 items-center justify-between gap-2 px-3 pb-1.5 pt-1">
        <h2 className="text-[13px] font-medium tracking-normal text-neutral-900 dark:text-neutral-100">
          {title}
        </h2>
        <div className="text-xs">{action}</div>
      </div>
      <div className="rounded-xl border border-neutral-200/90 bg-white p-4 shadow-card dark:border-neutral-800 dark:bg-neutral-950">
        {children}
      </div>
    </section>
  );
}

export function Label({
  text,
  children,
  hint,
}: {
  text: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{text}</span>
      <div className="mt-1">{children}</div>
      {hint ? <span className="mt-1 block text-xs text-neutral-500">{hint}</span> : null}
    </label>
  );
}

/** A quiet one-line "nothing here" inside a section. */
export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="text-sm text-neutral-500">{children}</div>;
}

/**
 * An empty state that teaches: what goes here, and the quickest way to get
 * something in. `tip` is one short line; `children` can add links or buttons.
 */
export function Tip({ tip, children }: { tip: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="text-sm text-neutral-500">
      <p>
        <span aria-hidden className="mr-1">
          💡
        </span>
        {tip}
      </p>
      {children ? <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

/**
 * A full empty state for a page or list: the brand rings faded, a title, a
 * line of help and an optional action.
 */
export function EmptyState({
  title,
  children,
  action,
  className = '',
}: {
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex animate-rise-in flex-col items-center rounded-2xl border border-neutral-200 bg-white px-6 py-12 text-center shadow-card [background-image:radial-gradient(rgb(9_9_11/0.07)_1px,transparent_1px)] [background-size:14px_14px] dark:border-neutral-800 dark:bg-neutral-950 dark:[background-image:radial-gradient(rgb(255_255_255/0.07)_1px,transparent_1px)] ${className}`}
    >
      <svg viewBox="0 0 100 100" aria-hidden className="mb-4 h-12 w-12 text-accent-400/80">
        <circle cx="38" cy="50" r="20" fill="none" stroke="currentColor" strokeWidth="6" />
        <circle
          cx="62"
          cy="50"
          r="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeOpacity="0.45"
        />
      </svg>
      <h3 className="text-base font-semibold">{title}</h3>
      {children ? <div className="mt-1.5 max-w-sm text-sm text-neutral-500">{children}</div> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

/** A grey placeholder block with a soft sheen, for loading screens. */
export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <span aria-hidden className={`skeleton block ${className}`} />;
}

/** Placeholder rows shaped like a list of people. */
export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-3">
          <Skeleton className="h-9 w-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton
              className={`h-3.5 ${i % 3 === 0 ? 'w-1/3' : i % 3 === 1 ? 'w-2/5' : 'w-1/4'}`}
            />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A small spinning ring for buttons that are working. */
export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={`animate-spin ${className}`} fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** A page title with an optional line under it and actions on the right. */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-neutral-500">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

const DOT: Record<string, string> = {
  rose: 'bg-rose-500',
  amber: 'bg-amber-500',
  sky: 'bg-sky-500',
  emerald: 'bg-emerald-500',
  violet: 'bg-violet-500',
  neutral: 'bg-neutral-400',
};

export function CircleDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[color] ?? DOT.neutral}`}
    />
  );
}

export function CircleBadge({ circle }: { circle: { name: string; color: string } | null }) {
  if (!circle) return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700 ring-1 ring-inset ring-neutral-200/70 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700/70">
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[circle.color] ?? DOT.neutral}`} />
      {circle.name}
    </span>
  );
}

const HEALTH: Record<TouchHealth, { cls: string; label: string }> = {
  ok: { cls: 'bg-emerald-500', label: 'In touch' },
  soon: { cls: 'bg-amber-400', label: 'Due soon' },
  due: { cls: 'bg-rose-500', label: 'Due for a check-in' },
  none: { cls: 'bg-transparent', label: '' },
};

/** Green, yellow, red: how they're doing against their cadence. */
export function HealthDot({ health }: { health: TouchHealth }) {
  if (health === 'none') return null;
  const h = HEALTH[health];
  return (
    <span
      role="img"
      title={h.label}
      aria-label={h.label}
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${h.cls}`}
    />
  );
}

export function Tag({ name }: { name: string }) {
  return (
    <span className="rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400">
      {name}
    </span>
  );
}

/** Soft tints for avatars, picked from the initials so a person keeps theirs. */
const AVATAR_TINTS = [
  'bg-accent-100 text-accent-800 dark:bg-accent-950 dark:text-accent-300',
  'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
  'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
  'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
];

export function avatarTint(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TINTS[h % AVATAR_TINTS.length]!;
}

export function Avatar({ initials, size = 'md' }: { initials: string; size?: 'md' | 'lg' }) {
  const s = size === 'lg' ? 'h-14 w-14 text-lg' : 'h-9 w-9 text-xs';
  return (
    <span
      aria-hidden
      className={`${s} ${avatarTint(initials)} inline-flex shrink-0 items-center justify-center rounded-full font-semibold ring-1 ring-inset ring-black/5 dark:ring-white/5`}
    >
      {initials}
    </span>
  );
}

export function PersonLink({ id, name }: { id: string; name: string }) {
  return (
    <Link
      href={`/people/${id}`}
      className="font-medium underline-offset-2 transition-colors hover:text-accent-700 hover:underline dark:hover:text-accent-400"
    >
      {name}
    </Link>
  );
}
