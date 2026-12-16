import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Runs scripts/ios-ci-seed.ts (not a test) with the web app's TypeScript and
// aliases, to prepare a server for the simulator run in CI.
export default defineConfig({
  root: fileURLToPath(new URL('../../..', import.meta.url)),
  resolve: {
    alias: { '@/': fileURLToPath(new URL('../src/', import.meta.url)) },
  },
  test: {
    include: ['apps/web/scripts/ios-ci-seed.ts'],
    environment: 'node',
  },
});
