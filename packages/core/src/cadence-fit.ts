/**
 * Adaptive cadences: learn how often you actually talk to someone and
 * suggest a cadence that matches, so nudges fit real life instead of a
 * guess made when you added them.
 */

import { CADENCE_PRESETS } from './checkin.js';

const DAY = 864e5;

/** Cadences we suggest, so the result reads like one you'd pick yourself. */
export const FIT_STEPS = [7, 14, 21, 30, 45, 60, 90, 120, 180, 365];

export interface CadenceFit {
  /** The suggested cadence in days. */
  days: number;
  /** Their usual gap in days (median of recent gaps). */
  usualGap: number;
  /** How many touches it's based on. */
  touches: number;
  /** "tighter" when you talk more often than the cadence says, "looser" when less. */
  direction: 'new' | 'tighter' | 'looser';
}

/** The nearest suggested step to `days`, measured in ratio (so 50 → 45, not 60). */
export function snapCadence(days: number): number {
  let best = FIT_STEPS[0]!;
  for (const s of FIT_STEPS) {
    if (Math.abs(Math.log(s / days)) < Math.abs(Math.log(best / days))) best = s;
  }
  return best;
}

/**
 * A cadence that matches this person's rhythm, or null when the current one
 * already fits or there isn't enough history. Needs 4+ separate touches in
 * the last two years. Uses the latest 8 gaps, so an old pattern fades out.
 */
export function fitCadence(
  touchTimes: number[],
  currentCadence: number | null,
  now: Date,
): CadenceFit | null {
  const since = now.getTime() - 730 * DAY;
  const s = touchTimes.filter((t) => t >= since && t <= now.getTime()).sort((a, b) => a - b);
  // Same-day touches (a call, then a text) are one check-in.
  const days: number[] = [];
  for (const t of s) {
    if (!days.length || t - days[days.length - 1]! >= 0.5 * DAY) days.push(t);
  }
  if (days.length < 4) return null;
  const gaps: number[] = [];
  for (let i = 1; i < days.length; i++) gaps.push((days[i]! - days[i - 1]!) / DAY);
  const recent = gaps.slice(-8).sort((a, b) => a - b);
  const mid = recent.length >> 1;
  const usual = recent.length % 2 ? recent[mid]! : (recent[mid - 1]! + recent[mid]!) / 2;
  const gap = Math.max(usual, 3);
  const fit = snapCadence(gap);
  if (!currentCadence) {
    return { days: fit, usualGap: Math.round(usual), touches: days.length, direction: 'new' };
  }
  const ratio = fit / currentCadence;
  if (ratio > 0.7 && ratio < 1.45) return null;
  return {
    days: fit,
    usualGap: Math.round(usual),
    touches: days.length,
    direction: ratio < 1 ? 'tighter' : 'looser',
  };
}

/** "every 3 weeks" style, for a suggested cadence. */
export function fitLabel(days: number): string {
  const preset = CADENCE_PRESETS.find((p) => p.days === days);
  if (preset) return preset.label.replace(/^Every/, 'every');
  if (days % 7 === 0 && days < 60) return `every ${days / 7} weeks`;
  if (days === 45) return 'every 6 weeks';
  if (days === 120) return 'every 4 months';
  return `every ${days} days`;
}
