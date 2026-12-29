import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against a real server on a throwaway database.
 *
 * Each browser shape gets its own server and its own empty data folder, so
 * the desktop and iPhone runs both go through first-run setup and never see
 * each other's people. Build first (`pnpm build`); `pnpm e2e` then starts
 * `next start` for each. Set E2E_DEV=1 to use `next dev` instead.
 */
const SHAPES = [
  { name: 'desktop', port: 3211, use: { ...devices['Desktop Chrome'] } },
  {
    name: 'iphone',
    port: 3212,
    // iPhone size, touch and user agent. Chromium rather than WebKit keeps CI
    // to one browser download; layout is what these runs check.
    use: { ...devices['iPhone 15'], browserName: 'chromium' as const },
  },
];

// Server and browser share a time zone, as on a Mac mini and the phone next to it.
process.env.TZ ??= 'America/Los_Angeles';

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: process.env.TZ,
    locale: 'en-US',
  },
  projects: SHAPES.flatMap((s) => [
    {
      name: `${s.name}-setup`,
      testMatch: /setup\.e2e\.ts/,
      use: { ...s.use, baseURL: `http://localhost:${s.port}` },
    },
    {
      name: s.name,
      testMatch: /(?<!setup|encryption|account)\.e2e\.ts$/,
      dependencies: [`${s.name}-setup`],
      use: {
        ...s.use,
        baseURL: `http://localhost:${s.port}`,
        storageState: `e2e/.auth/${s.name}.json`,
      },
    },
    {
      // On its own near the end: it swaps the database file under the server.
      name: `${s.name}-encryption`,
      testMatch: /encryption\.e2e\.ts$/,
      dependencies: [s.name],
      use: {
        ...s.use,
        baseURL: `http://localhost:${s.port}`,
        storageState: `e2e/.auth/${s.name}.json`,
      },
    },
    {
      // Changing the password signs every other spec's session out, so this
      // one goes last.
      name: `${s.name}-account`,
      testMatch: /account\.e2e\.ts$/,
      dependencies: [`${s.name}-encryption`],
      use: { ...s.use, baseURL: `http://localhost:${s.port}` },
    },
  ]),
  webServer: SHAPES.map((s) => ({
    command: `node e2e/server.mjs ${s.name} ${s.port}`,
    url: `http://localhost:${s.port}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'pipe' as const,
    stderr: 'pipe' as const,
  })),
});
