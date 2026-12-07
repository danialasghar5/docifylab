// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Short git commit, written into verification receipts as tool_version ("dev" without git).
function buildVersion() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev';
  } catch {
    return 'dev';
  }
}

export default defineConfig({
  site: 'https://docifylab.org',
  output: 'static',
  trailingSlash: 'never',
  devToolbar: { enabled: false },
  build: { format: 'file' },
  integrations: [
    sitemap({ filter: (page) => !page.includes('/workspace/') && !/\/saved\/?$/.test(page) }),
  ],
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      // citation-js imports this only for URL input, which we never use.
      alias: { 'sync-fetch-undici': fileURLToPath(new URL('./src/lib/stubs/sync-fetch.ts', import.meta.url)) },
    },
    define: { __DOCIFYLAB_VERSION__: JSON.stringify(buildVersion()) },
    worker: { format: 'es' },
    // Never inline scripts: workspace pages use a CSP with script-src 'self'.
    build: { assetsInlineLimit: 0 },
  },
});
