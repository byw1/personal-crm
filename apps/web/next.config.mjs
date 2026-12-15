import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // No `output: 'standalone'`: the Docker image ships the whole workspace and
  // starts with `next start`, like Comms. Trace from the monorepo root so
  // workspace packages resolve.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  eslint: { ignoreDuringBuilds: true },
  // The database package and its native SQLite driver load from node_modules
  // at runtime instead of being bundled (bundling breaks the native binding).
  serverExternalPackages: ['better-sqlite3', '@crm/db', 'web-push', 'nodemailer'],
  poweredByHeader: false,
  experimental: {
    // Contact imports post a whole address book (parsed in the browser, so
    // photos are already dropped) in one server action.
    serverActions: { bodySizeLimit: '25mb' },
  },
};

export default nextConfig;
