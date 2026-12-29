import { BRAND } from '@crm/brand';
import {
  APP_VERSION,
  allowDowngradeTo,
  compareVersions,
  ENCRYPTION_SINCE,
  encryptionStatus,
  getDb,
  planDowngrade,
  TOO_OLD,
  type Database,
} from '@crm/db';
import { runMode, type RunMode } from './runtime';
import { turnOffWebAccess } from './web-access';
import { canUpdateInPlace, gh, startUpdate } from './updates';

/**
 * Every released version, and whether this copy can move to it.
 *
 * Going up is always possible. Going down is possible when every database
 * change made since that version has an undo (packages/db/src/downgrade.ts):
 * the target's migration journal, read from its git tag, says where it stops,
 * and this database says what lies beyond that and what undoing it costs.
 */
export interface VersionInfo {
  version: string;
  ref: string;
  publishedAt: string;
  notes: string;
  url: string;
  prerelease: boolean;
  direction: 'newer' | 'current' | 'older';
  /** The newest finished release. */
  latest: boolean;
  /** Why this version can't be used, or null when it can. */
  blocked: string | null;
  /** What going back removes, in words. Empty: nothing. */
  loses: string[];
}

export interface GitHubRelease {
  tag_name: string;
  html_url: string;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets: { name: string }[];
}

const SEMVER = /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
/** How far back the page looks. Older ones still work with `crmctl use`. */
const SHOWN = 20;

/** The Mac app's download for this chip. Matches `Brand.dmgAssetName` in apps/mac. */
export const macAsset = (arch: string = process.arch) =>
  `${BRAND.slug}-mac-${arch === 'arm64' ? 'apple-silicon' : 'intel'}.dmg`;

/** Turn GitHub's releases into the list. `lastMigration` is null when unknown. */
export function describeVersions(
  releases: GitHubRelease[],
  opts: {
    db: Database;
    mode: RunMode;
    current?: string;
    arch?: string;
    lastMigration: (ref: string) => number | null;
    /** The database is encrypted, which versions before 0.2.0 can't read. */
    encrypted?: boolean;
  },
): VersionInfo[] {
  const current = opts.current ?? APP_VERSION;
  const usable = releases
    .filter((r) => !r.draft && SEMVER.test(r.tag_name))
    .map((r) => ({ ...r, version: r.tag_name.replace(/^v/, '') }))
    // Test versions show only to someone already on one.
    .filter((r) => !r.prerelease || current.includes('-') || r.version === current)
    .sort((a, b) => compareVersions(b.version, a.version));
  const newest = usable.find((r) => !r.prerelease)?.version;

  return usable.slice(0, SHOWN).map((r) => {
    const d = compareVersions(r.version, current);
    const direction = d > 0 ? 'newer' : d < 0 ? 'older' : 'current';
    let blocked: string | null = null;
    let loses: string[] = [];
    if (direction !== 'current' && opts.mode === 'app') {
      if (!r.assets.some((a) => a.name === macAsset(opts.arch))) {
        blocked = 'There’s no download of this version for this Mac.';
      }
    }
    if (
      direction === 'older' &&
      !blocked &&
      opts.encrypted &&
      compareVersions(r.version, ENCRYPTION_SINCE) < 0
    ) {
      blocked = TOO_OLD;
    }
    if (direction === 'older' && !blocked) {
      const last = opts.lastMigration(r.tag_name);
      if (last === null) {
        blocked = 'Couldn’t check whether your data can go back to this version. Try again later.';
      } else {
        const plan = planDowngrade(opts.db.$client, last);
        if (!plan.possible) blocked = `Your data can’t go back this far. ${plan.reason}`;
        loses = plan.loses;
      }
    }
    return {
      version: r.version,
      ref: r.tag_name,
      publishedAt: r.published_at ?? '',
      notes: (r.body ?? '').trim(),
      url: r.html_url,
      prerelease: r.prerelease,
      direction,
      latest: r.version === newest,
      blocked,
      loses,
    };
  });
}

const g = globalThis as typeof globalThis & {
  __crmReleases?: { at: number; list: GitHubRelease[] };
  /** A tag never changes, so neither does the answer. */
  __crmJournals?: Map<string, number>;
};
const CACHE_MS = 30 * 60 * 1000;

async function lastMigrationOf(ref: string): Promise<number | null> {
  const cache = (g.__crmJournals ??= new Map());
  const known = cache.get(ref);
  if (known !== undefined) return known;
  try {
    const res = await fetch(
      `https://raw.githubusercontent.com/${BRAND.repo}/${encodeURIComponent(ref)}/packages/db/migrations/meta/_journal.json`,
      { signal: AbortSignal.timeout(8000), cache: 'no-store' },
    );
    if (!res.ok) return null;
    const { entries } = (await res.json()) as { entries: { when: number }[] };
    const last = entries.at(-1)?.when;
    if (typeof last !== 'number') return null;
    cache.set(ref, last);
    return last;
  } catch {
    return null;
  }
}

export async function listVersions(
  force = false,
): Promise<{ versions: VersionInfo[]; error: string | null }> {
  try {
    if (force || !g.__crmReleases || Date.now() - g.__crmReleases.at > CACHE_MS) {
      g.__crmReleases = {
        at: Date.now(),
        list: (await gh<GitHubRelease[]>('releases?per_page=50')) ?? [],
      };
    }
    const list = g.__crmReleases.list;
    const older = list
      .map((r) => r.tag_name)
      .filter((t) => SEMVER.test(t) && compareVersions(t, APP_VERSION) < 0)
      .sort((a, b) => compareVersions(b, a))
      .slice(0, SHOWN);
    const found = new Map(
      await Promise.all(older.map(async (t) => [t, await lastMigrationOf(t)] as const)),
    );
    const versions = describeVersions(list, {
      db: getDb(),
      mode: runMode(),
      encrypted: encryptionStatus().on,
      lastMigration: (ref) => found.get(ref) ?? null,
    });
    return { versions, error: null };
  } catch (err) {
    return { versions: [], error: (err as Error).message };
  }
}

export type SwitchResult =
  { ok: true; started: boolean; steps: string | null } | { ok: false; error: string };

/**
 * Move to `version`, newer or older. The Mac app and the Mac service do it
 * themselves. For Docker and source installs this gives the data permission
 * to go back, and returns the commands that finish the job.
 */
export async function switchVersion(version: string): Promise<SwitchResult> {
  const { versions, error } = await listVersions();
  if (error) return { ok: false, error: `Couldn’t get the list of versions: ${error}` };
  const target = versions.find((v) => v.version === version);
  if (!target) return { ok: false, error: `Version ${version} isn’t there.` };
  if (target.direction === 'current') return { ok: false, error: 'That’s the version you’re on.' };
  if (target.blocked) return { ok: false, error: target.blocked };

  const mode = runMode();
  const inPlace = mode === 'app' || mode === 'mac';
  if (inPlace) {
    const can = canUpdateInPlace();
    if (!can.ok) return { ok: false, error: can.reason ?? 'Can’t change versions from here.' };
  }
  if (target.direction === 'older') {
    // Older versions don't guard the internet address, so close it before going back.
    const problem = await turnOffWebAccess();
    if (problem) {
      return { ok: false, error: `Couldn’t turn off Claude on the web first: ${problem}` };
    }
    allowDowngradeTo(target.version);
  }
  if (inPlace) {
    startUpdate(target);
    return { ok: true, started: true, steps: null };
  }
  return { ok: true, started: false, steps: manualSteps(mode, target) };
}

export function manualSteps(mode: RunMode, v: { version: string; ref: string }): string {
  return mode === 'docker'
    ? `# in the .env file next to docker-compose.yml:\nCRM_TAG=${v.version}\n\n# then run:\ndocker compose pull && docker compose up -d`
    : `# stop the CRM, then:\ngit fetch --tags && git checkout ${v.ref}\npnpm install && pnpm build && pnpm start`;
}
