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
