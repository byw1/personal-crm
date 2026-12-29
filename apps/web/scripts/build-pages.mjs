/**
 * `next build`, then a check that every page can find its own components.
 *
 * Now and then `next build` succeeds but leaves a component out of a page's
 * client manifest, and that page then only shows "Application error" (seen in
 * CI with Next 15.5 on two branches, for different components). So
 * look for it here, build again from scratch if it happened, and fail rather
 * than ship a broken page if it happens a second time.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(web, '.next');
const next = createRequire(import.meta.url).resolve('next/dist/bin/next');

function build() {
  const { status } = spawnSync(process.execPath, [next, 'build'], { cwd: web, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}

/** Every "page: component" a page uses on the server that its manifest lacks. */
function missing() {
  const app = join(dist, 'server', 'app');
  const found = [];
  let used = 0;
  for (const file of readdirSync(app, { recursive: true }).map(String)) {
    if (!file.endsWith('page_client-reference-manifest.js')) continue;
    const page = join(app, file.replace('_client-reference-manifest.js', '.js'));
    if (!existsSync(page)) continue;
    const scope = {};
    scope.globalThis = scope;
    scope.self = scope;
    runInNewContext(readFileSync(join(app, file), 'utf8'), scope);
    const [manifest] = Object.values(scope.__RSC_MANIFEST);
    const known = new Set(Object.keys(manifest.clientModules));
    const code = readFileSync(page, 'utf8');
    const refs = code.matchAll(
      /registerClientReference\)\(function\(\)\{[^}]*\},("[^"]+"),"[^"]+"/g,
    );
    for (const path of new Set([...refs].map((m) => JSON.parse(m[1])))) {
      used++;
      if (!known.has(path))
        found.push(`${file.replace('/page_client-reference-manifest.js', '')}: ${path}`);
    }
  }
  // A new Next version may write these files differently: say so, don't pass quietly.
  if (used === 0) {
    console.error('Found no client components in the build. Update scripts/build-pages.mjs.');
    process.exit(1);
  }
  return found;
}

build();
let lost = missing();
if (lost.length) {
  console.warn(`Next left these out of the build, building again:\n${lost.join('\n')}`);
  rmSync(dist, { recursive: true, force: true });
  build();
  lost = missing();
}
if (lost.length) {
  console.error(`These pages would not open:\n${lost.join('\n')}`);
  process.exit(1);
}
