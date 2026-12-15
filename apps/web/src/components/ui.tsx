import Link from 'next/link';
import type { TouchHealth } from '@crm/core/shared';

/** Shared look: inputs, buttons, sections. Plain Tailwind, light and dark. */

export const inputClass =
  'block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base outline-none sm:text-sm placeholder:text-neutral-400 focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-100 dark:focus:ring-neutral-100';

export const buttonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300';

export const quietButtonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-100 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800';

export const linkButtonClass =
  'text-sm text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline dark:hover:text-neutral-100';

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
      className={`scroll-mt-20 rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900 ${className}`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{title}</h2>
        {action}
      </div>
      {children}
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
    <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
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
      title={h.label}
      aria-label={h.label}
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${h.cls}`}
    />
  );
}

export function Tag({ name }: { name: string }) {
  return (
    <span className="rounded-full border border-neutral-200 px-2 py-0.5 text-xs text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">
      {name}
    </span>
  );
}

export function Avatar({ initials, size = 'md' }: { initials: string; size?: 'md' | 'lg' }) {
  const s = size === 'lg' ? 'h-14 w-14 text-lg' : 'h-9 w-9 text-xs';
  return (
    <span
      aria-hidden
      className={`${s} inline-flex shrink-0 items-center justify-center rounded-full bg-neutral-200 font-semibold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300`}
    >
      {initials}
    </span>
  );
}

export function PersonLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/people/${id}`} className="font-medium hover:underline">
      {name}
    </Link>
  );
}
