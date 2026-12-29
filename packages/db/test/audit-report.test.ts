import { describe, expect, it } from 'vitest';
import { isSerious, report, summarize } from '../../../scripts/audit-report.mjs';

const advisory = (module_name: string, severity: string, patched_versions = '>=2.0.0') => ({
  module_name,
  severity,
  patched_versions,
  title: `${module_name} hole`,
  url: 'https://github.com/advisories/GHSA-test',
  findings: [{ version: '1.0.0', paths: [`apps__web>${module_name}`] }],
});

describe('the package security report', () => {
  it('groups by package, worst first', () => {
    const packages = summarize({
      advisories: {
        1: advisory('b', 'moderate'),
        2: advisory('a', 'low'),
        3: advisory('b', 'high'),
      },
    });
    expect(packages.map((p) => [p.name, p.worst, p.issues.length])).toEqual([
      ['b', 'high', 2],
      ['a', 'low', 1],
    ]);
    expect(isSerious(packages)).toBe(true);
    expect(report(packages)).toContain('3 known holes in 2 packages');
    expect(report(packages)).toContain('fixed in `>=2.0.0`');
  });

  it('a moderate hole is reported but does not fail the check', () => {
    expect(isSerious(summarize({ advisories: { 1: advisory('a', 'moderate') } }))).toBe(false);
  });

  it('says so when there is no fix yet', () => {
    expect(report(summarize({ advisories: { 1: advisory('a', 'high', '<0.0.0') } }))).toContain(
      'no fix published yet',
    );
  });

  // The workflow closes its issue on this exact line.
  it('starts a clean report with "No known holes"', () => {
    expect(report(summarize({ advisories: {} }))).toMatch(/^No known holes/);
  });

  it('never takes a failed check for a clean one', () => {
    expect(() => summarize({ error: { message: 'registry is down' } })).toThrow('registry is down');
    expect(() => summarize({})).toThrow();
  });
});
