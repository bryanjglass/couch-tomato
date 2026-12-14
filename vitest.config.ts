import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Lets the Worker router be tested in Node without the workerd runtime.
      'cloudflare:workers': fileURLToPath(new URL('./tests/stubs/cloudflare-workers.ts', import.meta.url)),
    },
  },
  test: {
    // Each game under games/ keeps its own test suite; this one covers the platform.
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
