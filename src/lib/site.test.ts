import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GET } from '../pages/robots.txt';
import { siteJsonLd, SITE_URL } from './site';

describe('brand entity', () => {
  it('names DocifyLab with its alternate names on both the Organization and the WebSite', () => {
    for (const type of ['Organization', 'WebSite']) {
      const node = siteJsonLd['@graph'].find((n) => n['@type'] === type)!;
      expect(node).toMatchObject({ name: 'DocifyLab', alternateName: ['docifylab.org', 'Docify Lab'], url: 'https://docifylab.org' });
    }
    expect(SITE_URL).toBe('https://docifylab.org');
  });
});

describe('indexing', () => {
  it('robots.txt lets crawlers reach workspaces so they see the noindex, and points at the sitemap', async () => {
    const text = await (await GET({ site: new URL(SITE_URL) } as never)).text();
    expect(text).not.toContain('Disallow');
    expect(text).toContain('Sitemap: https://docifylab.org/sitemap-index.xml');
  });
  it('workspaces stay noindex and out of the sitemap', () => {
    expect(readFileSync('src/layouts/Workspace.astro', 'utf8')).toContain('<meta name="robots" content="noindex" />');
    expect(readFileSync('astro.config.mjs', 'utf8')).toContain("!page.includes('/workspace/')");
  });
});
