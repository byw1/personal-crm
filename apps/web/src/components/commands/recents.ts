/** Recently opened people and companies, kept in this browser for the palette. */
export interface Recent {
  href: string;
  title: string;
  subtitle?: string | null;
}

const KEY = 'crm.recent';
const MAX = 8;

export function readRecents(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((r) => r && typeof r.href === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(r: Recent) {
  try {
    const next = [r, ...readRecents().filter((x) => x.href !== r.href)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private mode or storage full: recents are a nicety.
  }
}

export function forgetRecents() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored, then.
  }
}
