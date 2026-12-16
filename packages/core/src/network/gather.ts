/**
 * Plan a gathering: pick a small group of people who are overdue for a
 * catch-up and would enjoy each other. Greedy and explainable: start from the
 * person who most needs a catch-up, then keep adding whoever fits the group
 * best (they already know each other, share tags, work together, same
 * circle), weighted towards those who are overdue.
 */
export interface GatherCandidate {
  id: string;
  name: string;
  firstName: string;
  /** How overdue, 0 (not due) to 1+ (a full cadence late or more). */
  overdue: number;
  /** Days overdue, for the reason line; null when not due. */
  overdueDays: number | null;
  tie: number;
  tags: string[];
  companies: string[];
  circleId: string | null;
}

/** A known link between two people and how it reads. */
export interface PairLink {
  strength: number;
  /** "out together 3 times", "partners", "introduced by you"… */
  label: string;
}

export interface GatherPick {
  id: string;
  name: string;
  firstName: string;
  reasons: string[];
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function affinity(
  a: GatherCandidate,
  b: GatherCandidate,
  links: Map<string, PairLink>,
): { score: number; why: string | null } {
  let score = 0;
  let why: string | null = null;
  const link = links.get(pairKey(a.id, b.id));
  if (link) {
    score += link.strength;
    why = `knows ${b.firstName} (${link.label})`;
  }
  const sharedTags = a.tags.filter((t) => b.tags.includes(t));
  if (sharedTags.length) {
    score += Math.min(0.6, 0.3 * sharedTags.length);
    why ??= `both ${sharedTags[0]} with ${b.firstName}`;
  }
  const sharedCo = a.companies.filter((c) => b.companies.includes(c));
  if (sharedCo.length) {
    score += 0.4;
    why ??= `also at ${sharedCo[0]} with ${b.firstName}`;
  }
  if (a.circleId && a.circleId === b.circleId) score += 0.15;
  return { score, why };
}

function urgency(c: GatherCandidate): number {
  return Math.min(1.5, c.overdue) * 0.6 + c.tie * 0.4;
}

/**
 * Up to `size` people. `seed` rotates the starting person among the five most
 * urgent, so "Shuffle" gives a different but still sensible group; `skip`
 * leaves people out; `keep` are always in (in order).
 */
export function pickGathering(
  candidates: GatherCandidate[],
  links: Map<string, PairLink>,
  opts: { size: number; seed?: number; skip?: Set<string>; keep?: string[] },
): GatherPick[] {
  const size = Math.max(2, Math.min(12, opts.size));
  const pool = candidates.filter((c) => !opts.skip?.has(c.id));
  if (pool.length === 0) return [];
  const byId = new Map(pool.map((c) => [c.id, c]));
  const group: GatherCandidate[] = [];
  for (const id of opts.keep ?? []) {
    const c = byId.get(id);
    if (c && !group.includes(c)) group.push(c);
  }
  if (group.length === 0) {
    const ranked = [...pool].sort(
      (a, b) => urgency(b) - urgency(a) || a.name.localeCompare(b.name),
    );
    const top = ranked.slice(0, Math.min(5, ranked.length));
    group.push(top[Math.abs(opts.seed ?? 0) % top.length]!);
  }
  const chosen = new Set(group.map((c) => c.id));
  while (group.length < size) {
    let best: GatherCandidate | null = null;
    let bestScore = -Infinity;
    for (const c of pool) {
      if (chosen.has(c.id)) continue;
      let fit = 0;
      for (const g of group) fit += affinity(c, g, links).score;
      const score = urgency(c) + (fit / group.length) * 1.2;
      if (score > bestScore || (score === bestScore && best && c.name < best.name)) {
        best = c;
        bestScore = score;
      }
    }
    if (!best) break;
    group.push(best);
    chosen.add(best.id);
  }
  return group.map((c) => {
    const reasons: string[] = [];
    if (c.overdueDays != null && c.overdueDays > 0)
      reasons.push(
        c.overdueDays >= 14
          ? `overdue by ${Math.round(c.overdueDays / 7)} weeks`
          : `overdue by ${c.overdueDays} day${c.overdueDays === 1 ? '' : 's'}`,
      );
    else if (c.overdue > 0) reasons.push('due for a catch-up');
    let bestWhy: { score: number; why: string | null } | null = null;
    for (const g of group) {
      if (g === c) continue;
      const a = affinity(c, g, links);
      if (a.why && (!bestWhy || a.score > bestWhy.score)) bestWhy = a;
    }
    if (bestWhy?.why) reasons.push(bestWhy.why);
    return { id: c.id, name: c.name, firstName: c.firstName, reasons };
  });
}
