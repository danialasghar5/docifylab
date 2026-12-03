// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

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
    worker: { format: 'es' },
  },
});
