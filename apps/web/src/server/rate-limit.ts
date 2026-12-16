/**
 * Failed-attempt limits for sign-in and the capture key. In memory: the app is
 * one process on one machine, and a restart forgetting the counts is fine.
 *
 * Two buckets per check: one per client address, and one for everyone, so a
 * client that fakes `x-forwarded-for` to get a fresh address each try still
 * runs into the shared cap. Only failures count; a success clears that
 * client's count.
 */
export interface LimitRule {
  /** Failures allowed in the window before further tries are refused. */
  max: number;
  windowMs: number;
}

export class FailureLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly perClient: LimitRule,
    private readonly overall: LimitRule,
    private readonly now: () => number = Date.now,
  ) {}

  private recent(key: string, windowMs: number): number[] {
    const cutoff = this.now() - windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  /** Milliseconds until this client may try again, or 0 if it may now. */
  retryAfter(client: string): number {
    const wait = (key: string, rule: LimitRule) => {
      const list = this.recent(key, rule.windowMs);
      if (list.length < rule.max) return 0;
      return list[list.length - rule.max]! + rule.windowMs - this.now();
    };
    return Math.max(wait(`c:${client}`, this.perClient), wait('*', this.overall));
  }

  fail(client: string): void {
    for (const key of [`c:${client}`, '*']) {
      const list = this.hits.get(key) ?? [];
      list.push(this.now());
      this.hits.set(key, list);
    }
    // Keep the map small if someone sprays addresses.
    if (this.hits.size > 10_000) {
      for (const key of this.hits.keys()) {
        if (key !== '*') this.recent(key, this.perClient.windowMs);
      }
    }
  }

  succeed(client: string): void {
    this.hits.delete(`c:${client}`);
  }
}

const MINUTE = 60_000;

/** Password and passkey sign-in: 5 misses per 15 minutes per address, 30 per hour overall. */
export const signInLimiter = new FailureLimiter(
  { max: 5, windowMs: 15 * MINUTE },
  { max: 30, windowMs: 60 * MINUTE },
);

/** Wrong capture keys (iOS Shortcut): 10 per 15 minutes per address, 50 per hour overall. */
export const captureKeyLimiter = new FailureLimiter(
  { max: 10, windowMs: 15 * MINUTE },
  { max: 50, windowMs: 60 * MINUTE },
);

/** "Try again in 3 minutes." */
export function waitMessage(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  return `Too many tries. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

/** The caller's address as the nearest proxy saw it, or "direct". */
export function clientKey(h: Headers): string {
  const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || h.get('x-real-ip')?.trim() || 'direct';
}

/** Wrong API keys (REST API, MCP, browser extension): 10 per 15 minutes per address, 50 per hour overall. */
export const apiKeyLimiter = new FailureLimiter(
  { max: 10, windowMs: 15 * MINUTE },
  { max: 50, windowMs: 60 * MINUTE },
);
