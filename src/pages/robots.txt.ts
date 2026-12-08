import type { APIRoute } from 'astro';

// /workspace/* is not disallowed on purpose: crawlers must fetch those pages to see their noindex
// (meta tag and X-Robots-Tag). A robots.txt block hides the noindex, and Google can then list the
// blocked URLs it finds in iframe src attributes as "Indexed, though blocked by robots.txt".
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL('sitemap-index.xml', site)}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
