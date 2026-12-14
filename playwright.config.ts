import { defineConfig } from '@playwright/test';

const API_PORT = Number(process.env.E2E_API_PORT ?? 8797);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4177);

/** Runs against the production build of the web app and a local Worker. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 240_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}/`,
    browserName: 'chromium',
    trace: 'off',
  },
  webServer: [
    {
      command: `npx wrangler dev --port ${API_PORT} --ip 127.0.0.1 --persist-to .wrangler/e2e-state`,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
      stdout: 'ignore',
    },
    {
      command: `npx vite build && npx vite preview --port ${WEB_PORT} --host 127.0.0.1`,
      url: `http://127.0.0.1:${WEB_PORT}/`,
      env: { CT_BACKEND_ORIGIN: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
      // The preview proxy logs a line for every socket a closing page drops.
      stdout: 'ignore',
      stderr: 'ignore',
    },
  ],
});
