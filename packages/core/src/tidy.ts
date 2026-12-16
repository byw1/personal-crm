/**
 * Small, safe tidy-ups the nightly clean-up makes: consistent phone
 * formats, trimmed names and lowercase emails. Each returns the tidied
 * value, or null when there's nothing to change (or it isn't sure).
 */

/**
 * North American numbers as "(415) 555-0123", whether typed as 4155550123,
 * 415.555.0123 or +1 415 555 0123. Other countries keep their digits and get
 * single spaces. Anything with an extension or letters is left alone.
 */
export function tidyPhone(value: string): string | null {
  const v = value.trim();
  if (!v || /[a-z]/i.test(v) || /[#;,]/.test(v)) return v !== value ? v : null;
  const plus = v.startsWith('+');
  const digits = v.replace(/\D/g, '');
  let nanp: string | null = null;
  if (!plus && digits.length === 10) nanp = digits;
  else if (
    digits.length === 11 &&
    digits.startsWith('1') &&
    (plus || /^1\D/.test(v) || /^1\d{10}$/.test(v))
  )
    nanp = digits.slice(1);
  if (nanp && /^[2-9]\d{2}[2-9]\d{6}$/.test(nanp)) {
    const out = `(${nanp.slice(0, 3)}) ${nanp.slice(3, 6)}-${nanp.slice(6)}`;
    return out !== value ? out : null;
  }
  const spaced = v.replace(/\s+/g, ' ');
  return spaced !== value ? spaced : null;
}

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
