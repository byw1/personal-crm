/**
 * Small, safe tidy-ups the nightly clean-up makes: consistent phone
 * formats (in phone.ts), trimmed names and lowercase emails. Each returns the tidied
 * value, or null when there's nothing to change (or it isn't sure).
 */

/** Trimmed, single-spaced text; null if unchanged. Empty stays as is (not ours to delete). */
export function tidyText(value: string | null | undefined): string | null {
  if (value == null) return null;
  const out = value.replace(/\s+/g, ' ').trim();
  return out && out !== value ? out : null;
}

export function tidyEmail(value: string): string | null {
  const out = value
    .trim()
    .toLowerCase()
    .replace(/^mailto:/, '');
  return out && out !== value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out) ? out : null;
}
