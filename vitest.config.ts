import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    // The web app's own import alias, for tests that load its server modules.
    alias: { '@/': fileURLToPath(new URL('./apps/web/src/', import.meta.url)) },
  },
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/**/test/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
    // The upgrade tests share one real database.
    fileParallelism: false,
  },
});
