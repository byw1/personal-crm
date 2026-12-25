#!/usr/bin/env node
// Proves people can move between the last release and this code, both ways,
// with the real builds: fill a database with the last release, upgrade it with
// this one, then let the last release take it back. Every row and the schema
// must be as they were.
//
//   pnpm build && node scripts/version-roundtrip.mjs [--from v0.1.0]
//
// Does nothing until there is a release to compare with.
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const Sqlite = createRequire(join(root, 'packages/db/package.json'))('better-sqlite3');
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });

const at = process.argv.indexOf('--from');
const from =
  at > 0
    ? process.argv[at + 1]
    : run('git', ['tag', '--list', 'v[0-9]*', '--sort=-v:refname'])
        .split('\n')
        .find((t) => /^v\d+\.\d+\.\d+$/.test(t));
if (!from) {
  console.log('No release yet, so nothing to compare with.');
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), 'roundtrip-'));
const old = join(work, 'old');
const data = join(work, 'data');
const migrate = (dir) =>
  spawnSync('node', [join(dir, 'packages/db/dist/migrate.js')], {
    env: { ...process.env, CRM_DATA_DIR: data, CRM_VERSION: '' },
    encoding: 'utf8',
  });
const must = (label, res) => {
  if (res.status !== 0) throw new Error(`${label} failed:\n${res.stdout}${res.stderr}`);
  console.log(`✓ ${label}`);
};

/** The schema and every row, minus the upgrade bookkeeping. */
function contents() {
  const db = new Sqlite(join(data, 'crm.sqlite'), { readonly: true });
  try {
    const schema = db
      .prepare(
        `select type, name, tbl_name, sql from sqlite_master
         where name not like 'sqlite_%' and tbl_name not like '\\_\\_crm\\_%' escape '\\'
         order by type, name`,
      )
      .all();
    const rows = {};
    // A full-text index keeps its own tables (search_index_data…), whose bytes
    // depend on the order things were written. What it holds is compared instead.
    const tables = schema.filter((s) => s.type === 'table');
    const virtual = tables.filter((t) => /^create virtual/i.test(t.sql)).map((t) => t.name);
    const internal = (name) => virtual.some((v) => name.startsWith(`${v}_`));
    for (const t of tables.filter((t) => !internal(t.name))) {
      rows[t.name] = db
        .prepare(`select * from "${t.name}"`)
        .all()
        .map((r) => JSON.stringify(r))
        .sort();
    }
    return { schema, rows };
  } finally {
    db.close();
  }
}

try {
  console.log(`${from} → this code → ${from}`);
  mkdirSync(data);
  run('git', ['worktree', 'add', '--detach', old, from], { stdio: 'ignore' });
  run('pnpm', ['install', '--frozen-lockfile', '--filter', '@crm/db...'], {
    cwd: old,
    stdio: 'ignore',
  });
  for (const pkg of ['@crm/brand', '@crm/db']) {
    run('pnpm', ['--filter', pkg, 'build'], { cwd: old, stdio: 'ignore' });
  }

  must(`${from} makes a database`, migrate(old));
  must(
    `${from} fills it with people`,
    spawnSync('node', [join(old, 'packages/db/dist/seed-demo.js'), '200'], {
      env: { ...process.env, CRM_DATA_DIR: data },
      encoding: 'utf8',
    }),
  );
  const before = contents();
  must('this code upgrades it', migrate(root));

  const { version } = JSON.parse(run('git', ['show', `${from}:package.json`]));
  mkdirSync(join(data, 'update'), { recursive: true });
  writeFileSync(join(data, 'update', 'allow-downgrade.json'), JSON.stringify({ to: version }));
  must(`${from} takes it back`, migrate(old));
  const after = contents();

  for (const name of new Set([...Object.keys(before.rows), ...Object.keys(after.rows)])) {
    if (JSON.stringify(before.rows[name]) !== JSON.stringify(after.rows[name])) {
      throw new Error(`"${name}" isn't as it was.`);
    }
  }
  if (JSON.stringify(before.schema) !== JSON.stringify(after.schema)) {
    throw new Error('The schema isn’t as it was.');
  }
  console.log(`✓ all ${before.rows.people.length} people and every other row came back unchanged`);
} catch (err) {
  console.error(`✗ ${err.message}`);
  process.exitCode = 1;
} finally {
  spawnSync('git', ['worktree', 'remove', '--force', old], { cwd: root });
  rmSync(work, { recursive: true, force: true });
}
