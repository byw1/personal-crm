/**
 * How strong your tie with someone is, 0..1, from what the CRM knows: how
 * close a cadence you keep (a stand-in for the circle), how recently you were
 * in touch, how often in the last year, and whether they're starred. Used to
 * rank who to ask for an intro and who fits a gathering.
 */
export interface TieInput {
  /** Effective cadence in days (person's own, else circle's); null for none. */
  cadenceDays: number | null;
  lastTouchAt: Date | null;
  /** Touches in the last 365 days. */
  touchesLastYear: number;
  starred?: boolean;
}

const DAY = 864e5;

export function tieStrength(p: TieInput, now: Date): number {
  const c = p.cadenceDays;
  const closeness = c == null ? 0.3 : c <= 14 ? 1 : c <= 31 ? 0.8 : c <= 92 ? 0.55 : 0.4;
  const since = p.lastTouchAt ? (now.getTime() - p.lastTouchAt.getTime()) / DAY : Infinity;
  const recency =
    since <= 30
      ? 1
      : since <= 90
        ? 0.75
        : since <= 180
          ? 0.55
          : since <= 365
            ? 0.35
            : since < Infinity
              ? 0.15
              : 0.05;
  const frequency = Math.min(1, p.touchesLastYear / 12);
  const score = 0.4 * closeness + 0.35 * recency + 0.25 * frequency + (p.starred ? 0.1 : 0);
  return Math.round(Math.min(1, score) * 100) / 100;
}

/** Words for a tie score, for the screen. */
export function tieLabel(score: number): 'Close' | 'Good' | 'Light' | 'Faint' {
  return score >= 0.7 ? 'Close' : score >= 0.5 ? 'Good' : score >= 0.3 ? 'Light' : 'Faint';
}
