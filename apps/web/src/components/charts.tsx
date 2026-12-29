/**
 * Small server-rendered bar charts: one series each, in the accent colour,
 * with a native tooltip on every bar. No chart library, no client JS.
 */

import { formatDate } from '@crm/core/shared';

const short = (d: Date) => formatDate(d, { year: false });
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface Bar {
  value: number;
  /** Tooltip and screen reader text for the bar. */
  label: string;
  /** Muted, e.g. the week that isn't over yet. */
  partial?: boolean;
}

/**
 * Vertical bars from a shared baseline, drawn as flex columns so they stay
 * crisp at any width. Bars keep a small gap and rounded tops; zero weeks show
 * a faint stub so the rhythm (and the gaps in it) stays readable. Each column
 * is the full chart height, so its tooltip is easy to hit.
 */
export function BarChart({
  bars,
  ticks,
  title,
  className = 'h-28',
}: {
  bars: Bar[];
  /** Axis labels under some bars: index → text. */
  ticks?: Map<number, string>;
  title: string;
  className?: string;
}) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  const n = bars.length;
  return (
    <figure>
      <div
        role="img"
        aria-label={title}
        className={`flex items-end gap-[2px] border-b border-neutral-200 dark:border-neutral-800 ${className}`}
      >
        {bars.map((b, i) => (
          <div key={i} title={b.label} className="flex h-full min-w-0 flex-1 items-end">
            <div
              className={`w-full rounded-t-[3px] ${
                b.value === 0
                  ? 'bg-neutral-200 dark:bg-neutral-800'
                  : b.partial
                    ? 'bg-accent-500/45 dark:bg-accent-400/45'
                    : 'bg-accent-500 dark:bg-accent-400'
              }`}
              style={{ height: b.value ? `max(4px, ${(b.value / max) * 100}%)` : '2px' }}
            />
          </div>
        ))}
      </div>
      {ticks ? (
        <div aria-hidden className="relative mt-1 h-4 text-[11px] text-neutral-500">
          {[...ticks.entries()].map(([i, text]) => (
            <span
              key={i}
              // Centred under its bar, but the last one hugs the right edge.
              className={`absolute whitespace-nowrap ${i === n - 1 ? '' : '-translate-x-1/2'}`}
              style={i === n - 1 ? { right: 0 } : { left: `${((i + 0.5) / n) * 100}%` }}
            >
              {text}
            </span>
          ))}
        </div>
      ) : null}
    </figure>
  );
}

/** Ticks every few bars from week starts, e.g. "Jul 7". */
export function weekTicks(starts: Date[], every = 4): Map<number, string> {
  const m = new Map<number, string>();
  for (let i = starts.length - 1; i >= 0; i -= every) m.set(i, short(starts[i]!));
  return m;
}

export function weekLabel(start: Date, count: number, noun = 'touch', current = false) {
  const plural = noun === 'touch' ? 'touches' : `${noun}s`;
  return `${current ? 'This week' : `Week of ${short(start)}`}: ${count} ${count === 1 ? noun : plural}`;
}

export function monthTicks(): Map<number, string> {
  return new Map(MONTH.map((m, i) => [i, m[0]!] as [number, string]));
}

export const monthName = (i: number) =>
  [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ][i]!;

/**
 * A one-line sparkline of weekly touches for the person page: tiny bars,
 * no axis, tooltip per week.
 */
export function Sparkline({
  weeks,
  label,
}: {
  weeks: { start: Date; count: number }[];
  label: string;
}) {
  return (
    <BarChart
      title={label}
      className="h-8"
      bars={weeks.map((w, i) => ({
        value: w.count,
        label: weekLabel(w.start, w.count, 'touch', i === weeks.length - 1),
        partial: i === weeks.length - 1,
      }))}
    />
  );
}
