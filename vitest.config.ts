import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Same stub as the site build (astro.config.mjs), so tests run what the browser runs.
  resolve: {
    alias: { 'sync-fetch-undici': fileURLToPath(new URL('./src/lib/stubs/sync-fetch.ts', import.meta.url)) },
  },
  test: { include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts'] },
});
