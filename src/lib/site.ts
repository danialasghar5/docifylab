/** Site creator, used in the footer and as author/creator in JSON-LD. */
export const creator = {
  '@type': 'Person',
  name: 'Danial Asghar',
  url: 'https://danialasghar.com',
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
