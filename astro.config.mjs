// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { headersFile } from './src/lib/security-headers.ts';
import { declaredServices } from './src/lib/workspace-services.ts';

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
    {
      // Security headers for Cloudflare static assets, generated from src/lib/security-headers.ts.
      // Workspaces whose tool declares services get a per-route CSP naming only those services.
      name: 'docifylab-headers',
      hooks: {
        'astro:build:done': ({ dir }) =>
          writeFileSync(
            new URL('_headers', dir),
            headersFile(declaredServices(fileURLToPath(new URL('./src/content/tools', import.meta.url)))),
          ),
      },
    },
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
