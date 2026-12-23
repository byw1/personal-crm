#!/usr/bin/env node
// Versions, in one place. The Release workflow runs this; so can you.
//
//   node scripts/release.mjs next <patch|minor|major|1.2.3>   what it would be called
//   node scripts/release.mjs bump <patch|minor|major|1.2.3>   write it everywhere
//   node scripts/release.mjs notes <version>                  its part of CHANGELOG.md
//
// What the number promises (docs/versioning.md):
//   patch  fixes. The database doesn't change.
//   minor  new things. The database may change, and can be changed back.
//   major  you can't go back to before it without restoring a backup.
// `bump` refuses a number that breaks its promise.
//
// Built-ins only, and everything about this repository is in CONFIG, so the
// file can be copied to another project.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CONFIG = {
  /** Every file that holds the version, and how to find it there. The first is the source. */
  versionFiles: [
    ['package.json', /("version": ")([^"]+)(")/],
    ['packages/brand/package.json', /("version": ")([^"]+)(")/],
    ['packages/core/package.json', /("version": ")([^"]+)(")/],
    ['packages/db/package.json', /("version": ")([^"]+)(")/],
    ['apps/web/package.json', /("version": ")([^"]+)(")/],
    ['packages/db/src/version.ts', /(PACKAGE_VERSION = ')([^']+)(')/],
  ],
  changelog: 'CHANGELOG.md',
  /** Drizzle migrations and their undos; null for a project without a database. */
  migrations: 'packages/db/migrations',
};

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8');
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

export function nextVersion(current, bump, { released = true } = {}) {
  if (SEMVER.test(bump)) return bump;
  const m = SEMVER.exec(current);
  if (!m) throw new Error(`"${current}" isn't a version.`);
  if (!['patch', 'minor', 'major'].includes(bump)) {
    throw new Error('Say patch, minor, major or an exact version.');
  }
  // Nothing is out yet: the first release is the version already written down.
  if (!released) return current;
  const [major, minor, patch] = m.slice(1, 4).map(Number);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  // 1.2.3-rc.1 → 1.2.3
  return m[4] ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch + 1}`;
}

/** Why `to` promises too little for what changed since `from`, or null. */
export function brokenPromise(from, to, { newMigrations, irreversible }) {
  const [a, b] = [from, to].map((v) => SEMVER.exec(v).slice(1, 4).map(Number));
  const kind = b[0] !== a[0] ? 'major' : b[1] !== a[1] ? 'minor' : 'patch';
  if (irreversible.length && kind !== 'major') {
    return `${irreversible.join(', ')} can't be undone, so this has to be a major version.`;
  }
  if (newMigrations.length && kind === 'patch') {
    return `${newMigrations.join(', ')} changes the database, so this has to be at least a minor version.`;
  }
  return null;
}

/** Move what's under "Unreleased" to a heading for `version`. */
export function cutChangelog(text, version, date, fallback = '') {
  const m = /^## Unreleased[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);
  if (!m) throw new Error('CHANGELOG.md has no "## Unreleased" heading.');
  const notes = m[1].trim() || fallback.trim();
  if (!notes) throw new Error('CHANGELOG.md has nothing under "## Unreleased".');
  const rest = text.slice(m.index + m[0].length);
  return `${text.slice(0, m.index)}## Unreleased\n\n## ${version} (${date})\n\n${notes}\n${rest ? `\n${rest}` : ''}`;
}

export function notesFor(text, version) {
  const parts = text.split(/^## /m).slice(1);
  const part = parts.find((p) => p.split(/[\s(]/, 1)[0] === version);
  return part ? part.slice(part.indexOf('\n') + 1).trim() : null;
}

function lastTag() {
  try {
    return git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*').trim();
  } catch {
    return null;
  }
}

function databaseChanges(since) {
  if (!CONFIG.migrations) return { newMigrations: [], irreversible: [] };
  const journal = `${CONFIG.migrations}/meta/_journal.json`;
  const tags = (text) => JSON.parse(text).entries.map((e) => e.tag);
  const old = new Set(tags(git('show', `${since}:${journal}`)));
  const newMigrations = tags(read(journal)).filter((t) => !old.has(t));
  const irreversible = newMigrations.filter((t) => {
    const down = join(root, CONFIG.migrations, 'down', `${t}.sql`);
    return !existsSync(down) || /^--\s*irreversible:/im.test(readFileSync(down, 'utf8'));
  });
  return { newMigrations, irreversible };
}

function main([cmd, arg]) {
  const [sourceFile, sourcePattern] = CONFIG.versionFiles[0];
  const current = sourcePattern.exec(read(sourceFile))[2];
  if (cmd === 'notes') {
    const notes = notesFor(read(CONFIG.changelog), arg);
    if (!notes) throw new Error(`CHANGELOG.md has nothing for ${arg}.`);
    return console.log(notes);
  }
  if (cmd !== 'next' && cmd !== 'bump') throw new Error('Use: next, bump or notes.');

  const last = lastTag();
  const version = nextVersion(current, arg, { released: !!last });
  if (last) {
    const problem = brokenPromise(last.slice(1), version, databaseChanges(last));
    if (problem) throw new Error(problem);
  }
  if (cmd === 'bump') {
    for (const [file, pattern] of CONFIG.versionFiles) {
      const text = read(file);
      if (!pattern.test(text)) throw new Error(`Found no version in ${file}.`);
      writeFileSync(join(root, file), text.replace(pattern, `$1${version}$3`));
    }
    const date = new Date().toISOString().slice(0, 10);
    writeFileSync(
      join(root, CONFIG.changelog),
      cutChangelog(read(CONFIG.changelog), version, date, process.env.FALLBACK_NOTES),
    );
  }
  console.log(version);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  }
}
