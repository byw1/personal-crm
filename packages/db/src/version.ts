/**
 * The release this build is.
 *
 * Release builds pass the tag's version in `CRM_VERSION` (the Docker image
 * does), so a build from a `v1.4.0` tag says 1.4.0 even if package.json was
 * not bumped. Everything else falls back to `PACKAGE_VERSION`, which
 * `version.test.ts` keeps in step with the root package.json.
 */
export const PACKAGE_VERSION = '0.1.0';

export const APP_VERSION: string =
  (typeof process !== 'undefined' && process.env.CRM_VERSION?.trim().replace(/^v/, '')) ||
  PACKAGE_VERSION;

/**
 * "0.10.0" > "0.9.3"; a pre-release ("1.0.0-rc.1") sorts below its release.
 * Returns a negative number, zero, or a positive number, like a comparator.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core = '', pre] = String(v).trim().replace(/^v/, '').split('-', 2);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}
