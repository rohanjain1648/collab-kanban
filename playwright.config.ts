import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
/** Set BASE_URL to run the suite against a deployed app instead of a local server. */
const remote = process.env.BASE_URL;

export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: remote ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: remote
    ? undefined
    : {
        command: 'npm run build:web && npm start',
        url: `http://localhost:${PORT}/api/health`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: { PORT: String(PORT), PGLITE_DIR: 'memory', FAILURE_RATE: '0', SERVE_STATIC: 'web/dist' },
      },
});
