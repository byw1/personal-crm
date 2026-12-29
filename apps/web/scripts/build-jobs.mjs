/**
 * Bundle the jobs process (src/server/jobs/main.ts) to .next/jobs/jobs.mjs.
 * Runs after `next build`, which clears .next. Next can't build it: it makes
 * pages and routes, and this is a plain Node script.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import nextConfig from '../next.config.mjs';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const { metafile } = await build({
  absWorkingDir: web,
  entryPoints: ['src/server/jobs/main.ts'],
  outfile: '.next/jobs/jobs.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // `import 'server-only'` is empty under this condition, as it is in Next.
  conditions: ['react-server'],
  // Loaded from node_modules, for the same reasons as in the web server.
  external: nextConfig.serverExternalPackages,
  // CommonJS packages inside the bundle still call require().
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
  sourcemap: 'linked',
  metafile: true,
  logLevel: 'warning',
});

const pages = Object.keys(metafile.inputs).filter((f) =>
  /node_modules\/(next|react|react-dom)\//.test(f),
);
if (pages.length) {
  console.error(
    `The jobs process pulled in ${pages[0]}. Background work can't use page code\n` +
      '(cookies, redirect, revalidatePath): move what it needs into its own file.',
  );
  process.exit(1);
}
const kb = Object.values(metafile.outputs).find((o) => o.entryPoint)?.bytes ?? 0;
console.log(`Jobs process: .next/jobs/jobs.mjs, ${Math.round(kb / 1024)} KB`);
