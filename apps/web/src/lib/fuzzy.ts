/**
 * Small fuzzy matcher for the command palette. Scores how well `query`
 * matches `text`: whole-word and prefix hits beat scattered letters, and a
 * query that isn't a subsequence of the text doesn't match at all.
 * Returns 0 for no match; higher is better.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = text.toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const wordStart = t.indexOf(` ${q}`);
  if (wordStart >= 0) return 600 - wordStart;
  const inside = t.indexOf(q);
  if (inside >= 0) return 400 - inside;

  // Every word of the query starts a word of the text: "new per" → "New person".
  const words = t.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const parts = q.split(/\s+/).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => words.some((w) => w.startsWith(p)))) return 300;

  // Letters in order, with a bonus for each letter that starts a word.
  let score = 0;
  let ti = 0;
  for (const ch of q.replace(/\s+/g, '')) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return 0;
    score += found === 0 || /[^\p{L}\p{N}]/u.test(t[found - 1] ?? '') ? 8 : found === ti ? 4 : 1;
    ti = found + 1;
  }
  return Math.min(score, 200);
}

/** Best score across a command's title and keywords. */
export function bestScore(query: string, title: string, keywords: readonly string[] = []): number {
  let best = fuzzyScore(query, title);
  for (const k of keywords) best = Math.max(best, fuzzyScore(query, k) * 0.9);
  return best;
}
