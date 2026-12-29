#!/usr/bin/env node
/**
 * `pnpm audit`, written for a person.
 *
 *   node scripts/audit-report.mjs [file.md]
 *
 * Prints which packages have known security holes, how bad they are and the
 * version that fixes them (and writes the same to `file.md`). Exits 1 when any
 * is high or critical, 2 when the check itself couldn't run, so a scan that
 * failed is never mistaken for a clean one.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ORDER = ['critical', 'high', 'moderate', 'low', 'info'];

/** Group the advisories in `pnpm audit --json` by package, worst first. */
export function summarize(audit) {
  if (!audit || typeof audit.advisories !== 'object' || audit.advisories === null) {
    throw new Error(audit?.error?.message ?? 'pnpm audit gave no list of advisories');
  }
  const byName = new Map();
  for (const a of Object.values(audit.advisories)) {
    const p = byName.get(a.module_name) ?? {
      name: a.module_name,
      worst: 'info',
      installed: new Set(),
      via: new Set(),
      issues: [],
    };
    if (ORDER.indexOf(a.severity) < ORDER.indexOf(p.worst)) p.worst = a.severity;
    for (const f of a.findings ?? []) {
      p.installed.add(f.version);
      for (const path of f.paths ?? []) p.via.add(path);
    }
    p.issues.push({
      severity: a.severity,
      title: a.title,
      url: a.url,
      fixedIn: a.patched_versions,
    });
    byName.set(a.module_name, p);
  }
  return [...byName.values()]
    .map((p) => ({
      ...p,
      installed: [...p.installed],
      via: [...p.via],
      issues: p.issues.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity)),
    }))
    .sort(
      (a, b) =>
        ORDER.indexOf(a.worst) - ORDER.indexOf(b.worst) || a.name.localeCompare(b.name, 'en'),
    );
}

export const isSerious = (packages) =>
  packages.some((p) => p.worst === 'critical' || p.worst === 'high');

export function report(packages) {
  if (packages.length === 0) return 'No known holes in any package.\n';
  const count = packages.reduce((n, p) => n + p.issues.length, 0);
  const lines = [
    `${count} known ${count === 1 ? 'hole' : 'holes'} in ${packages.length} ${packages.length === 1 ? 'package' : 'packages'}, worst first.`,
    '',
  ];
  for (const p of packages) {
    lines.push(`### ${p.name} ${p.installed.join(', ')} (${p.worst})`, '');
    for (const i of p.issues) {
      const fix =
        i.fixedIn && i.fixedIn !== '<0.0.0' ? `fixed in \`${i.fixedIn}\`` : 'no fix published yet';
      lines.push(`- **${i.severity}**: [${i.title}](${i.url}), ${fix}`);
    }
    lines.push(
      '',
      `Comes in through: ${p.via
        .slice(0, 5)
        .map((v) => `\`${v}\``)
        .join(', ')}`,
      '',
    );
  }
  lines.push(
    'To fix: `pnpm update -r <package>`, or, when it comes in through another package that',
    "hasn't moved yet, a line under `overrides` in `pnpm-workspace.yaml`.",
  );
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = spawnSync('pnpm', ['audit', '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  let packages;
  try {
    packages = summarize(JSON.parse(run.stdout));
  } catch (err) {
    console.error(`The security check couldn't run: ${err.message}\n${run.stderr ?? ''}`);
    process.exit(2);
  }
  const text = report(packages);
  console.log(text);
  if (process.argv[2]) writeFileSync(process.argv[2], text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.exit(isSerious(packages) ? 1 : 0);
}
