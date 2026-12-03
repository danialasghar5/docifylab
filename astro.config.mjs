// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  site: 'https://docifylab.org',
  output: 'static',
  trailingSlash: 'never',
  devToolbar: { enabled: false },
  build: { format: 'file' },
  integrations: [
    sitemap({ filter: (page) => !page.includes('/workspace/') }),
  ],
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      // citation-js imports this only for URL input, which we never use.
      alias: { 'sync-fetch-undici': fileURLToPath(new URL('./src/lib/stubs/sync-fetch.ts', import.meta.url)) },
    },
    worker: { format: 'es' },
    // Never inline scripts: workspace pages use a CSP with script-src 'self'.
    build: { assetsInlineLimit: 0 },
  },
});
