import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 8797);

/**
 * Runs against the app as it is deployed: one local Worker serving both the
 * built web app and the API.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 240_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    browserName: 'chromium',
    trace: 'off',
  },
  webServer: {
    command: `npx vite build && npx wrangler dev --port ${PORT} --ip 127.0.0.1 --assets dist --persist-to .wrangler/e2e-state`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { WRANGLER_SEND_METRICS: 'false' },
    stdout: 'ignore',
  },
});
