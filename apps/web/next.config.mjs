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
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
};

export default nextConfig;
