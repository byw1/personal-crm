/**
 * How heavy and how slow is every signed-in page, with 5,000 people?
 *
 *   pnpm build && pnpm budget            # seeds .data/budget once, then checks
 *   pnpm budget --only=/,/people         # just these
 *   pnpm budget --people=500             # a smaller address book
 *
 * Starts the built app on a throwaway database, signs in, opens every page
 * under app/(app) (a new page is picked up by itself) and compares it with
 * scripts/page-budget.json. CI runs this on every pull request, and fails
 * when a page sends more than its limit. Weight is exact, so its limits are
 * tight. Time depends on the machine, so its limit only catches a page that
 * has become several times slower.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;

const budget = JSON.parse(readFileSync(join(root, 'scripts', 'page-budget.json'), 'utf8'));
const people = Number(arg('people', '5000'));
const only = arg('only', '').split(',').filter(Boolean);
const RUNS = Number(arg('runs', '5'));
const dataDir = arg('data', join(root, '.data', `budget-${people}`));

// ---- A database with everyone in it (kept between runs, it takes a while) ----
const env = {
  ...process.env,
  CRM_DATA_DIR: dataDir,
  CRM_BACKUP_BEFORE_UPGRADE: 'off',
  // Background work would blur the timings.
  CRM_JOBS: 'off',
  NODE_ENV: 'production',
};
const run = (...cmd) => {
  const r = spawnSync(process.execPath, cmd, { cwd: root, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd.join(' ')} failed:\n${r.stdout}${r.stderr}`);
};
const fresh = !existsSync(join(dataDir, 'crm.sqlite'));
mkdirSync(dataDir, { recursive: true });
try {
  run('packages/db/dist/migrate.js');
  if (fresh) run('packages/db/dist/seed-demo.js', String(people));
} catch (err) {
  if (fresh) rmSync(dataDir, { recursive: true, force: true });
  throw err;
}

process.env.CRM_DATA_DIR = dataDir;
const { getDb, closeDb } = await import('../packages/db/dist/index.js');
const { STABLE } = await import('../packages/brand/dist/index.js');
const db = getDb().$client;
const token = randomBytes(32).toString('base64url');
const now = Date.now();
db.prepare(
  `insert or ignore into users (id, email, name, role, password_hash, created_at, updated_at)
   values ('usr_budget', 'budget@example.com', 'Budget', 'owner', 'x', ?, ?)`,
).run(now, now);
db.prepare(`delete from sessions where user_id = 'usr_budget'`).run();
db.prepare(
  `insert into sessions (id, user_id, expires_at, remember, method, created_at, last_seen_at)
   values (?, 'usr_budget', ?, 1, 'password', ?, ?)`,
).run(createHash('sha256').update(token).digest('base64url'), now + 864e5, now, now);
// The person and company with the most on their page.
const ids = {
  people: db
    .prepare('select person_id as id from touch_people group by person_id order by count(*) desc')
    .get()?.id,
  companies: db
    .prepare(
      `select company_id as id from positions where company_id is not null
       group by company_id order by count(*) desc`,
    )
    .get()?.id,
};
closeDb();

// ---- Every page ----
const appDir = join(root, 'apps', 'web', 'src', 'app', '(app)');
const routes = readdirSync(appDir, { recursive: true })
  .map(String)
  .filter((f) => f === 'page.tsx' || f.endsWith(`${sep}page.tsx`))
  .map((f) => '/' + relative('.', dirname(f)).split(sep).join('/'))
  .sort();
const urlFor = (route) => {
  const url = route.replace('[id]', ids[route.split('/')[1]] ?? '');
  if (url.includes('[')) throw new Error(`Add an example address for ${route} to page-budget.mjs`);
  return url + (budget.pages[route]?.query ?? '');
};

const port = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port: p } = s.address();
    s.close(() => resolve(p));
  });
});
const next = join(root, 'apps/web/node_modules/next/dist/bin/next');
const server = spawn(
  process.execPath,
  [next, 'start', 'apps/web', '-p', String(port), '-H', '127.0.0.1'],
  { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] },
);
process.on('exit', () => server.kill());
const base = `http://127.0.0.1:${port}`;
for (let i = 0; ; i++) {
  if (
    await fetch(`${base}/api/health`).then(
      (r) => r.ok,
      () => false,
    )
  )
    break;
  if (i > 120) throw new Error('The server never started.');
  await new Promise((r) => setTimeout(r, 250));
}

const headers = { cookie: `${STABLE.sessionCookie}=${token}` };
const get = async (url) => {
  const t = performance.now();
  const res = await fetch(base + url, { headers, redirect: 'manual' });
  const body = await res.text();
  return { ms: performance.now() - t, status: res.status, body };
};
const scripts = new Map();
const scriptKB = async (html) => {
  let total = 0;
  for (const src of new Set([...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]))) {
    if (!scripts.has(src)) scripts.set(src, gzipSync((await get(src)).body).length);
    total += scripts.get(src);
  }
  return total / 1024;
};

const rows = [];
await get('/');
for (const route of routes) {
  if (only.length && !only.includes(route)) continue;
  const limit = { ...budget.default, ...budget.pages[route] };
  const url = urlFor(route);
  const first = await get(url);
  const times = [];
  for (let i = 0; i < RUNS; i++) times.push((await get(url)).ms);
  times.sort((a, b) => a - b);
  const row = {
    route,
    kb: Buffer.byteLength(first.body) / 1024,
    js: await scriptKB(first.body),
    ms: times[Math.floor(RUNS / 2)],
    limit,
    problems: [],
  };
  if (first.status >= 300) row.problems.push(`answered ${first.status}`);
  if (row.kb > limit.kb) row.problems.push(`page is ${row.kb.toFixed(0)} KB, limit ${limit.kb}`);
  if (row.js > limit.js)
    row.problems.push(`scripts are ${row.js.toFixed(0)} KB, limit ${limit.js}`);
  if (row.ms > limit.ms) row.problems.push(`took ${row.ms.toFixed(0)} ms, limit ${limit.ms}`);
  rows.push(row);
}
server.kill();

const over = rows.filter((r) => r.problems.length);
const table = [
  `| Page | Weight (limit) | Scripts, zipped (limit) | Time (limit) | |`,
  `| --- | --- | --- | --- | --- |`,
  ...[...rows]
    .sort((a, b) => b.kb - a.kb)
    .map(
      (r) =>
        `| ${r.route} | ${r.kb.toFixed(0)} KB (${r.limit.kb}) | ${r.js.toFixed(0)} KB (${r.limit.js}) | ${r.ms.toFixed(0)} ms (${r.limit.ms}) | ${r.problems.length ? 'OVER' : ''} |`,
    ),
].join('\n');
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Page weight with ${people} people\n\n${table}\n`,
  );
if (over.length) {
  console.error(`\n${over.length} over the limit:`);
  for (const r of over) console.error(`  ${r.route}: ${r.problems.join('; ')}`);
  console.error(
    '\nShow fewer rows and link to the rest (docs/performance.md). If the page really needs\n' +
      'the weight, raise its limit in scripts/page-budget.json and say why in the pull request.',
  );
}
process.exit(over.length ? 1 : 0);
