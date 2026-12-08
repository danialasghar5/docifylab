/** Site creator, used in the footer and as author/creator in JSON-LD. */
export const creator = {
  '@type': 'Person',
  name: 'Danial Asghar',
  url: 'https://danialasghar.com',
} as const;

export const SITE_URL = 'https://docifylab.org';

/**
 * The brand entity Google should recognise. Every content page carries these two nodes (Base.astro);
 * other nodes point at them by @id. Google reads the site name from the WebSite node on the homepage.
 */
export const ORGANIZATION_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;
const brandNames = { name: 'DocifyLab', alternateName: ['docifylab.org', 'Docify Lab'] };
export const siteJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': ORGANIZATION_ID,
      ...brandNames,
      url: SITE_URL,
      logo: `${SITE_URL}/favicon.svg`,
      email: 'contact@docifylab.org',
      founder: creator,
    },
    {
      '@type': 'WebSite',
      '@id': WEBSITE_ID,
      ...brandNames,
      url: SITE_URL,
      inLanguage: 'en',
      publisher: { '@id': ORGANIZATION_ID },
    },
  ],
} as const;

/** Origins a workspace may contact, keyed by the service names used in tool content. */
export const serviceOrigins: Record<string, string> = {
  Crossref: 'https://api.crossref.org',
  OpenAlex: 'https://api.openalex.org',
};

/**
 * Public contact address shown on /contact, /privacy and /terms.
 * Forwarded to the owner by Cloudflare Email Routing. Also sent to Crossref and OpenAlex as the
 * polite-pool contact (DEFAULT_MAILTO in src/lib/research/resolve.ts).
 */
export const contactEmail = 'contact@docifylab.org';

/** "Last updated" date for the privacy policy and terms. Change it whenever either page changes. */
export const legalUpdated = { iso: '2026-12-07', label: '7 December 2026' } as const;
